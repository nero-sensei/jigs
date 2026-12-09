import {
  AccountRole,
  type Address,
  type Instruction,
  address,
  createNoopSigner,
  createSolanaRpcFromTransport,
  getAddressDecoder,
  getBase58Decoder,
  getBase64Decoder,
  getBase64Encoder,
  getSignersFromTransactionMessage,
  getTransactionDecoder,
} from "@solana/kit";
import {
  PROGRAM_ADDRESS,
  Permission,
  codecs,
  generated,
  getMultisigPda,
  getProposalPda,
  getTransactionPda,
  getVaultPda,
} from "@sqds/multisig-kit";
import { expect, test, vi } from "vite-plus/test";
import {
  buildVaultProposal,
  getSquadsVault,
  resolveSquadsAddress,
  simulateProposal,
  simulateVaultAction,
} from "./index.ts";

const addressOf = (seed: number) => getAddressDecoder().decode(new Uint8Array(32).fill(seed));
const system = address("11111111111111111111111111111111");
const creator = createNoopSigner(addressOf(1));
const voteOnly = createNoopSigner(addressOf(2));
const recipient = addressOf(3);
const createKey = addressOf(4);
const [multisigAddress, bump] = await getMultisigPda({ createKey });
const vaultIndex = 7;
const [vault] = await getVaultPda({ multisigPda: multisigAddress, index: vaultIndex });
const lastIndex = 9_007_199_254_740_991n;
const signatureAt = (i: number) => getBase58Decoder().decode(new Uint8Array(64).fill(i + 1));

const transfer = (authority: Address): Instruction => ({
  programAddress: system,
  accounts: [
    { address: authority, role: AccountRole.WRITABLE_SIGNER },
    { address: recipient, role: AccountRole.WRITABLE },
  ],
  data: Uint8Array.of(2, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0),
});

const input = {
  multisigAddress,
  vaultIndex,
  creator,
  version: 0 as const,
  buildInstructions: (owner: Address) => [transfer(owner)],
};

function rpcFor({
  owner = PROGRAM_ADDRESS,
  badDiscriminator = false,
  missing = false,
  history,
}: {
  owner?: Address;
  badDiscriminator?: boolean;
  missing?: boolean;
  history?: unknown[];
} = {}) {
  const data = Uint8Array.from(
    generated.getMultisigEncoder().encode({
      createKey,
      configAuthority: system,
      threshold: 2,
      timeLock: 0,
      transactionIndex: lastIndex,
      staleTransactionIndex: 0n,
      rentCollector: null,
      bump,
      members: [
        { key: creator.address, permissions: { mask: Permission.Initiate } },
        { key: voteOnly.address, permissions: { mask: Permission.Vote } },
        { key: addressOf(5), permissions: { mask: Permission.Vote | Permission.Execute } },
      ],
    }),
  );
  if (badDiscriminator) data[0] = 0;

  return createSolanaRpcFromTransport(async ({ payload }) => {
    const { method, params } = payload as { method: string; params: [string, object] };
    if (history && method === "getSignaturesForAddress") {
      expect(params[1]).toMatchObject({ commitment: "confirmed" });
      return { result: history.map((_, i) => ({ signature: signatureAt(i), err: null })) } as never;
    }
    if (history && method === "getTransaction") {
      expect(params[1]).toEqual({
        encoding: "jsonParsed",
        commitment: "confirmed",
        maxSupportedTransactionVersion: 1,
      });
      const hit = history.findIndex((_, i) => signatureAt(i) === params[0]);
      expect(hit).toBeGreaterThanOrEqual(0);
      return { result: history[hit] } as never;
    }
    if (history && method === "getAccountInfo" && params[0] !== multisigAddress)
      return { result: { context: { slot: 1 }, value: null } } as never;
    expect(payload).toMatchObject({
      method: "getAccountInfo",
      params: [
        multisigAddress,
        {
          encoding: "base64",
          commitment: "confirmed",
        },
      ],
    });
    return {
      jsonrpc: "2.0",
      id: "1",
      result: {
        context: { slot: 1 },
        value: missing
          ? null
          : {
              data: [getBase64Decoder().decode(data), "base64"],
              executable: false,
              lamports: 1_000_000n,
              owner,
              space: BigInt(data.length),
            },
      },
    } as never;
  });
}

test.each([0, 1] as const)(
  "packs the vault action and active proposal in one v%s transaction without voting",
  async (version) => {
    const built = await buildVaultProposal(rpcFor(), { ...input, version });
    const [main] = await getVaultPda({ multisigPda: multisigAddress, index: 0 });
    const index = lastIndex + 1n;
    const [transactionAddress] = await getTransactionPda({ multisigPda: multisigAddress, index });
    const [proposalAddress] = await getProposalPda({
      multisigPda: multisigAddress,
      transactionIndex: index,
    });
    expect(built).toMatchObject({
      vaultAddress: vault,
      transactionIndex: index,
      transactionAddress,
      proposalAddress,
      threshold: 2,
      squadsUrl: `https://app.squads.so/squads/${main}/transactions/${transactionAddress}`,
      message: { version, feePayer: { address: creator.address } },
    });
    expect(getSignersFromTransactionMessage(built.message)).toEqual([creator]);

    expect(built.message.instructions).toHaveLength(2);
    const [store, open] = built.message.instructions;
    expect(store?.programAddress).toBe(PROGRAM_ADDRESS);
    expect(open?.programAddress).toBe(PROGRAM_ADDRESS);
    const stored = generated.parseVaultTransactionCreateInstruction(
      store as Parameters<typeof generated.parseVaultTransactionCreateInstruction>[0],
    );
    const proposal = generated.parseProposalCreateInstruction(
      open as Parameters<typeof generated.parseProposalCreateInstruction>[0],
    );
    expect(stored.accounts).toMatchObject({
      multisig: { address: multisigAddress },
      transaction: { address: transactionAddress },
      creator: { address: creator.address },
      rentPayer: { address: creator.address },
    });
    expect(stored.data.args).toMatchObject({ vaultIndex, ephemeralSigners: 0 });
    const message = codecs
      .getTransactionMessageDecoder()
      .decode(stored.data.args.transactionMessage);
    expect(message).toMatchObject({ numSigners: 1, accountKeys: [vault, recipient, system] });
    expect(message.instructions).toEqual([
      {
        programIdIndex: 2,
        accountIndexes: [0, 1],
        data: [...(transfer(vault).data ?? [])],
      },
    ]);
    expect(proposal.accounts).toMatchObject({
      multisig: { address: multisigAddress },
      proposal: { address: proposalAddress },
    });
    expect(proposal.data).toMatchObject({ transactionIndex: index, draft: false });
  },
);

test("looks up the selected Squad vault without a wallet and rejects a non-Squad account", async () => {
  await expect(getSquadsVault(rpcFor(), multisigAddress, vaultIndex)).resolves.toMatchObject({
    vaultAddress: vault,
    threshold: 2,
  });
  await expect(
    getSquadsVault(rpcFor({ owner: system }), multisigAddress, vaultIndex),
  ).rejects.toThrow("Expected a Squads v4 multisig account");
});

test("accepts a config directly without scanning transaction history", async () => {
  const [main] = await getVaultPda({ multisigPda: multisigAddress, index: 0 });
  await expect(resolveSquadsAddress(rpcFor(), multisigAddress)).resolves.toEqual({
    multisigAddress,
    vaultAddress: main,
    vaultIndex: 0,
  });
});

const historicalExecute = (inputVault: Address) => ({
  version: 1,
  transaction: {
    message: {
      instructions: [
        {
          programId: PROGRAM_ADDRESS,
          accounts: [multisigAddress, inputVault],
          data: getBase58Decoder().decode(generated.getVaultTransactionExecuteDiscriminatorBytes()),
        },
      ],
    },
  },
  meta: { err: null },
});

test("proves a dashboard address belongs to the exact non-default vault, even if a newer record is unavailable", async () => {
  const found = await resolveSquadsAddress(
    rpcFor({ history: [null, historicalExecute(vault)] }),
    vault,
  );
  expect(found).toEqual({ multisigAddress, vaultAddress: vault, vaultIndex });
  const proposal = await buildVaultProposal(rpcFor(), { ...input, ...found });
  expect(proposal.vaultAddress).toBe(vault);
});

test("never accepts an unrelated account merely mentioned by an executed Squad transaction", async () => {
  await expect(
    resolveSquadsAddress(rpcFor({ history: [historicalExecute(recipient)] }), recipient),
  ).rejects.toThrow("Could not verify this Squad vault from recent activity");
});

test("does not guess a parent for a vault without recent history", async () => {
  await expect(resolveSquadsAddress(rpcFor({ history: [] }), vault)).rejects.toThrow(
    "Could not verify this Squad vault from recent activity",
  );
});

test("rejects a proposal the planner can only pack into separate transactions", async () => {
  await expect(
    buildVaultProposal(rpcFor(), {
      ...input,
      buildInstructions: (owner) => [{ ...transfer(owner), data: new Uint8Array(800) }],
    }),
  ).rejects.toThrow("must fit in one transaction");
});

test.each([voteOnly, createNoopSigner(recipient)])(
  "rejects a wallet without Initiate before building the action",
  async (signer) => {
    const buildInstructions = vi.fn(input.buildInstructions);
    await expect(
      buildVaultProposal(rpcFor(), { ...input, creator: signer, buildInstructions }),
    ).rejects.toThrow("cannot initiate");
    expect(buildInstructions).not.toHaveBeenCalled();
  },
);

test("distinguishes an account missing from this network", async () => {
  await expect(buildVaultProposal(rpcFor({ missing: true }), input)).rejects.toThrow(
    "Squads multisig account not found",
  );
});

test.each([{ owner: system }, { badDiscriminator: true }])(
  "rejects a non-multisig account (%j)",
  async (options) => {
    await expect(buildVaultProposal(rpcFor(options), input)).rejects.toThrow(
      "Expected a Squads v4 multisig account",
    );
  },
);

test.each([-1, 256, 1.5])("rejects vault index %s", async (index) => {
  await expect(buildVaultProposal(rpcFor(), { ...input, vaultIndex: index })).rejects.toThrow(
    "vault index",
  );
});

test("rejects an action requiring the proposer's signature during execution", async () => {
  await expect(
    buildVaultProposal(rpcFor(), {
      ...input,
      buildInstructions: () => [transfer(creator.address)],
    }),
  ).rejects.toThrow("requires a signer other than the selected vault");
});

function simulationRpc(
  err: unknown,
  logs: string[],
  signers: string[] = [creator.address, vault],
  balances: { preBalances: bigint[]; postBalances: bigint[] } | object = {},
) {
  return createSolanaRpcFromTransport(async ({ payload }) => {
    const { method, params } = payload as { method: string; params: [string, object] };
    expect(method).toBe("simulateTransaction");
    expect(params[1]).toEqual({
      encoding: "base64",
      commitment: "confirmed",
      replaceRecentBlockhash: true,
      sigVerify: false,
    });
    const { signatures } = getTransactionDecoder().decode(getBase64Encoder().encode(params[0]));
    expect(Object.keys(signatures)).toEqual(signers);
    return { result: { context: { slot: 1 }, value: { err, logs, ...balances } } } as never;
  });
}

test("simulates the action as the vault would execute it, paid by the proposer", async () => {
  await expect(
    simulateVaultAction(simulationRpc(null, []), creator.address, [transfer(vault)]),
  ).resolves.toBeNull();
});

test.each([
  [
    [
      "Program log: AnchorError occurred. Error Code: DepositLimitExceeded. Error Number: 6038. Error Message: Deposit limit exceeded.",
    ],
    "Deposit limit exceeded.",
  ],
  [["Transfer: insufficient lamports 0, need 2039280"], "The vault needs a little SOL"],
  [["Program log: Error: insufficient funds"], "does not hold enough"],
  [["Program failed"], "The action failed in simulation."],
])("explains a failed simulation from its logs", async (logs, reason) => {
  await expect(
    simulateVaultAction(simulationRpc({ InstructionError: [0, "Custom"] }, logs), creator.address, [
      transfer(vault),
    ]),
  ).resolves.toContain(reason);
});

test("simulates opening the proposal from the proposer's wallet and reports its cost", async () => {
  const { message } = await buildVaultProposal(rpcFor(), input);
  const balances = { preBalances: [10_000_000n], postBalances: [3_812_640n] };
  await expect(
    simulateProposal(
      simulationRpc(null, [], [creator.address], balances),
      creator.address,
      message.instructions,
    ),
  ).resolves.toEqual({ issue: null, spent: 6_187_360n });
});

test("tells the proposer when their wallet cannot pay the proposal rent", async () => {
  const { message } = await buildVaultProposal(rpcFor(), input);
  const logs = ["Transfer: insufficient lamports 1244030, need 2468880"];
  await expect(
    simulateProposal(
      simulationRpc({ InstructionError: [1, { Custom: 1 }] }, logs, [creator.address]),
      creator.address,
      message.instructions,
    ),
  ).resolves.toEqual({
    issue: "Your wallet needs more SOL to pay rent for the proposal.",
    spent: null,
  });
});

test("rejects an empty action", async () => {
  await expect(
    buildVaultProposal(rpcFor(), { ...input, buildInstructions: () => [] }),
  ).rejects.toThrow("at least one instruction");
});
