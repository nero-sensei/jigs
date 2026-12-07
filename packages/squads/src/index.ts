import {
  type Address,
  type GetAccountInfoApi,
  type GetSignaturesForAddressApi,
  type GetTransactionApi,
  type Instruction,
  type MaybeEncodedAccount,
  type Rpc,
  type SimulateTransactionApi,
  type TransactionSigner,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransaction,
  containsBytes,
  createTransactionMessage,
  createTransactionPlanner,
  fetchEncodedAccount,
  flattenTransactionPlan,
  getBase58Encoder,
  getBase64EncodedWireTransaction,
  isAddress,
  isSignature,
  isSignerRole,
  lamports,
  pipe,
  sequentialInstructionPlan,
  setTransactionMessageFeePayer,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import {
  PROGRAM_ADDRESS,
  Permission,
  Permissions,
  generated,
  getProposalPda,
  getTransactionPda,
  getVaultPda,
  instructions,
} from "@sqds/multisig-kit";

const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const vaultInstructions = [
  generated.getVaultTransactionExecuteDiscriminatorBytes(),
  generated.getBatchExecuteTransactionDiscriminatorBytes(),
  generated.getSpendingLimitUseDiscriminatorBytes(),
];

function decodeMultisig(account: MaybeEncodedAccount) {
  if (
    !account.exists ||
    account.programAddress !== PROGRAM_ADDRESS ||
    account.executable ||
    !containsBytes(account.data, generated.getMultisigDiscriminatorBytes(), 0)
  )
    return null;
  return generated.decodeMultisig(account).data;
}

export async function resolveSquadsAddress(
  rpc: Rpc<GetAccountInfoApi & GetSignaturesForAddressApi & GetTransactionApi>,
  input: Address,
  abortSignal?: AbortSignal,
) {
  const commitment = "confirmed";
  const options = abortSignal ? { abortSignal } : {};
  const account = await fetchEncodedAccount(rpc, input, { commitment, ...options });
  if (decodeMultisig(account)) {
    const [vaultAddress] = await getVaultPda({ multisigPda: input, index: 0 });
    return { multisigAddress: input, vaultAddress, vaultIndex: 0 };
  }
  if (account.exists && (account.executable || account.programAddress !== SYSTEM_PROGRAM))
    throw new Error("Expected a Squads v4 multisig account");

  const limit = 20;
  const recent = await rpc.getSignaturesForAddress(input, { commitment, limit }).send(options);
  const checked = new Set<Address>();
  for (const entry of recent.slice(0, limit)) {
    abortSignal?.throwIfAborted();
    if (entry?.err !== null || typeof entry.signature !== "string" || !isSignature(entry.signature))
      continue;
    const tx = await rpc
      .getTransaction(entry.signature, {
        commitment,
        encoding: "jsonParsed",
        maxSupportedTransactionVersion: 1,
      })
      .send(options)
      .catch(() => null);
    if (tx?.meta?.err !== null || !Array.isArray(tx.transaction?.message?.instructions)) continue;
    const candidates = [
      ...tx.transaction.message.instructions,
      ...(Array.isArray(tx.meta.innerInstructions)
        ? tx.meta.innerInstructions.flatMap((group) =>
            Array.isArray(group?.instructions) ? group.instructions : [],
          )
        : []),
    ];
    for (const instruction of candidates) {
      if (
        instruction?.programId !== PROGRAM_ADDRESS ||
        !("accounts" in instruction) ||
        !Array.isArray(instruction.accounts) ||
        !instruction.accounts.includes(input) ||
        typeof instruction.data !== "string" ||
        !/^[1-9A-HJ-NP-Za-km-z]+$/.test(instruction.data)
      )
        continue;
      const candidate: unknown = instruction.accounts[0];
      if (typeof candidate !== "string" || !isAddress(candidate) || checked.has(candidate))
        continue;
      const data = getBase58Encoder().encode(instruction.data);
      if (!vaultInstructions.some((discriminator) => containsBytes(data, discriminator, 0)))
        continue;
      checked.add(candidate);
      if (!decodeMultisig(await fetchEncodedAccount(rpc, candidate, { commitment, ...options })))
        continue;
      for (let vaultIndex = 0; vaultIndex <= 255; vaultIndex++) {
        abortSignal?.throwIfAborted();
        const [vaultAddress] = await getVaultPda({ multisigPda: candidate, index: vaultIndex });
        if (vaultAddress === input) return { multisigAddress: candidate, vaultAddress, vaultIndex };
      }
    }
  }
  abortSignal?.throwIfAborted();
  throw new Error("Could not verify this Squad vault from recent activity");
}

export async function getSquadsVault(
  rpc: Rpc<GetAccountInfoApi>,
  multisigAddress: Address,
  vaultIndex: number,
) {
  if (!Number.isInteger(vaultIndex) || vaultIndex < 0 || vaultIndex > 255)
    throw new Error("Squads vault index must be an integer from 0 to 255");

  const account = await fetchEncodedAccount(rpc, multisigAddress, { commitment: "confirmed" });
  if (!account.exists) throw new Error("Squads multisig account not found");
  const multisig = decodeMultisig(account);
  if (!multisig) throw new Error("Expected a Squads v4 multisig account");

  const [vaultAddress] = await getVaultPda({ multisigPda: multisigAddress, index: vaultIndex });
  const { members, threshold, transactionIndex } = multisig;
  return { vaultAddress, members, threshold, transactionIndex };
}

export async function buildVaultProposal(
  rpc: Rpc<GetAccountInfoApi>,
  {
    multisigAddress,
    vaultIndex,
    creator,
    version,
    buildInstructions,
  }: {
    multisigAddress: Address;
    vaultIndex: number;
    creator: TransactionSigner;
    version: 0 | 1;
    buildInstructions: (vault: Address) => readonly Instruction[] | Promise<readonly Instruction[]>;
  },
) {
  const {
    vaultAddress,
    members,
    threshold,
    transactionIndex: lastIndex,
  } = await getSquadsVault(rpc, multisigAddress, vaultIndex);
  const member = members.find(({ key }) => key === creator.address);
  if (!member || !Permissions.has(member.permissions, Permission.Initiate))
    throw new Error("Connected wallet cannot initiate proposals for this Squad");

  const action = await buildInstructions(vaultAddress);
  if (action.length === 0) throw new Error("Squads proposal requires at least one instruction");
  if (
    action.some((ix) =>
      ix.accounts?.some(({ address, role }) => isSignerRole(role) && address !== vaultAddress),
    )
  )
    throw new Error("Squads proposal requires a signer other than the selected vault");

  const transactionIndex = lastIndex + 1n;
  const [[transactionAddress], [proposalAddress], [squadAddress], createVaultTransaction] =
    await Promise.all([
      getTransactionPda({ multisigPda: multisigAddress, index: transactionIndex }),
      getProposalPda({ multisigPda: multisigAddress, transactionIndex }),
      getVaultPda({ multisigPda: multisigAddress, index: 0 }),
      instructions.vaultTransactionCreate({
        multisigPda: multisigAddress,
        transactionIndex,
        creator,
        vaultIndex,
        ephemeralSigners: 0,
        transactionMessage: { payerKey: vaultAddress, instructions: action },
      }),
    ]);
  const createProposal = generated.getProposalCreateInstruction({
    multisig: multisigAddress,
    proposal: proposalAddress,
    creator,
    rentPayer: creator,
    transactionIndex,
    draft: false,
  });

  const planner = createTransactionPlanner({
    createTransactionMessage: () =>
      setTransactionMessageFeePayerSigner(creator, createTransactionMessage({ version })),
  });
  const [transaction, extra] = flattenTransactionPlan(
    await planner(sequentialInstructionPlan([createVaultTransaction, createProposal])),
  );
  if (!transaction || extra)
    throw new Error("Squads proposal creation must fit in one transaction");

  return {
    vaultAddress,
    transactionAddress,
    proposalAddress,
    transactionIndex,
    threshold,
    squadsUrl: `https://app.squads.so/squads/${squadAddress}/transactions/${transactionAddress}`,
    message: transaction.message,
  };
}

async function simulate(
  rpc: Rpc<SimulateTransactionApi>,
  feePayer: Address,
  ixs: readonly Instruction[],
  abortSignal?: AbortSignal,
) {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayer(feePayer, tx),
    (tx) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: blockhash(SYSTEM_PROGRAM), lastValidBlockHeight: 0n },
        tx,
      ),
    (tx) => appendTransactionMessageInstructions(ixs, tx),
  );
  const { value } = await rpc
    .simulateTransaction(getBase64EncodedWireTransaction(compileTransaction(message)), {
      encoding: "base64",
      commitment: "confirmed",
      replaceRecentBlockhash: true,
      sigVerify: false,
    })
    .send(abortSignal ? { abortSignal } : undefined);
  const [before] = value.preBalances ?? [];
  const [after] = value.postBalances ?? [];
  return {
    failed: value.err !== null,
    logs: value.logs ?? [],
    spent: before !== undefined && after !== undefined ? lamports(before - after) : null,
  };
}

function explain(logs: readonly string[], noLamports: string) {
  const reason = logs.map((log) => /Error Message: (.+?)\.?$/.exec(log)?.[1]).find(Boolean);
  if (reason) return `${reason}.`;
  if (logs.some((log) => log.includes("insufficient lamports"))) return noLamports;
  if (logs.some((log) => log.endsWith("Error: insufficient funds")))
    return "The vault does not hold enough of this token.";
  return "The action failed in simulation.";
}

export async function simulateVaultAction(
  rpc: Rpc<SimulateTransactionApi>,
  feePayer: Address,
  action: readonly Instruction[],
  abortSignal?: AbortSignal,
) {
  const { failed, logs } = await simulate(rpc, feePayer, action, abortSignal);
  return failed
    ? explain(logs, "The vault needs a little SOL to open the token account it receives into.")
    : null;
}

export async function simulateProposal(
  rpc: Rpc<SimulateTransactionApi>,
  creator: Address,
  proposal: readonly Instruction[],
  abortSignal?: AbortSignal,
) {
  const { failed, logs, spent } = await simulate(rpc, creator, proposal, abortSignal);
  return {
    issue: failed
      ? explain(logs, "Your wallet needs more SOL to pay rent for the proposal.")
      : null,
    spent,
  };
}
