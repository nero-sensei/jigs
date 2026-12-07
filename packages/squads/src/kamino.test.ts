import {
  AccountRole,
  type Address,
  address,
  createSolanaRpcFromTransport,
  getAddressEncoder,
  getBase64Decoder,
  getProgramDerivedAddress,
  getU64Encoder,
} from "@solana/kit";
import {
  AccountState,
  type ExtensionArgs,
  TOKEN_2022_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
  type TokenArgs,
  findAssociatedTokenPda,
  getMintEncoder,
  getTokenEncoder,
} from "@solana-program/token-2022";
import { expect, test } from "vite-plus/test";
import {
  buildKaminoInstructions,
  getKaminoPool,
  getKaminoPosition,
  matchKaminoPool,
} from "./kamino.ts";

const klend = address("KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD");
const vault = address("7W2knopF17mjUkwXLHbeh9CTZnEAayggHcohdRgKHAAP");
const system = address("11111111111111111111111111111111");
const usdc = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const wsol = address("So11111111111111111111111111111111111111112");
const usdg = address("2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH");
const usdcMarket = address("7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF");
const usdcReserve = address("D6q6wuQSrifJKZYpR1M8R4YawnLDtDsMmWM1NbBmgJ59");
const usdGMarket = address("BJnbcRHqvppTyGesLzWASGKnmnF1wq9jZu6ExrjT7wvF");
const usdGReserve = address("Q5av3wh8j9KCqSjs9njUdsPhrMSKBCUyr4VyUndUUFA");
const supplyVault = address("GZcAe6WMYn4qHHYGsvKeR1vmRSZd286MrBWz1bDBnBiL");
const receiptsMint = address("5sC8jeNn3FLfdddi3yxNQQU2yf55xZmkKZnP9UDGQ56S");
const url = `https://kamino.com/earn/lend/${usdGMarket}/${usdGReserve}`;
const liquidity = 9_007_199_254_740_993n;
const encodeAddress = getAddressEncoder();
const u64 = (n: bigint) => getU64Encoder().encode(n);

function account(data: Uint8Array | ReturnType<typeof u64>, owner: Address) {
  return {
    data: [getBase64Decoder().decode(data), "base64"],
    owner,
    executable: false,
    space: BigInt(data.length),
    lamports: 2_039_280n,
  };
}

function rpcFor(accounts: ReadonlyMap<string, unknown>) {
  return createSolanaRpcFromTransport(async ({ payload }) => {
    const request = payload as { method: string; params: [string, object] };
    expect(request.method).toBe("getAccountInfo");
    expect(request.params[1]).toMatchObject({ encoding: "base64", commitment: "confirmed" });
    return {
      result: { context: { slot: 1 }, value: accounts.get(request.params[0]) ?? null },
    } as never;
  });
}

async function fixture({
  market = usdGMarket,
  mint = usdg,
  symbol = "USDG",
  decimals = 6,
  extensions = null,
}: {
  market?: Address;
  mint?: Address;
  symbol?: string;
  decimals?: number;
  extensions?: ExtensionArgs[] | null;
} = {}) {
  const program = mint === usdg ? TOKEN_2022_PROGRAM_ADDRESS : TOKEN_PROGRAM_ADDRESS;
  const [authority, bump] = await getProgramDerivedAddress({
    programAddress: klend,
    seeds: ["lma", encodeAddress.encode(market)],
  });
  const marketData = new Uint8Array(4664);
  marketData.set([246, 114, 50, 98, 72, 157, 28, 120]);
  marketData.set(u64(BigInt(bump)), 16);
  marketData.set(new TextEncoder().encode("Ethena Market"), 3248);
  const reserveData = new Uint8Array(8624);
  reserveData.set([43, 242, 204, 202, 26, 247, 59, 127]);
  for (const [offset, key] of [
    [32, market],
    [128, mint],
    [160, supplyVault],
    [408, program],
    [2560, receiptsMint],
  ] as const)
    reserveData.set(encodeAddress.encode(key), offset);
  for (const [offset, value] of [
    [8, 1n],
    [224, liquidity],
    [272, BigInt(decimals)],
    [5016, 100n],
  ] as const)
    reserveData.set(u64(value), offset);
  reserveData.set(new TextEncoder().encode(symbol), 5032);
  const liquidityMint = {
    mintAuthority: null,
    freezeAuthority: null,
    supply: 1n,
    decimals,
    isInitialized: true,
    extensions,
  };
  const receiptMint = { ...liquidityMint, mintAuthority: authority, decimals: 6, extensions: null };
  const accounts = new Map<string, unknown>([
    [market, account(marketData, klend)],
    [usdGReserve, account(reserveData, klend)],
    [mint, account(getMintEncoder().encode(liquidityMint), program)],
    [receiptsMint, account(getMintEncoder().encode(receiptMint), TOKEN_PROGRAM_ADDRESS)],
    [
      supplyVault,
      tokenAccount(mint, liquidity, program, {
        owner: authority,
        isNative: mint === wsol ? 2_039_280n : null,
      }),
    ],
  ]);
  const [assetAta] = await findAssociatedTokenPda({ owner: vault, mint, tokenProgram: program });
  const [receiptAta] = await findAssociatedTokenPda({
    owner: vault,
    mint: receiptsMint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  return {
    accounts,
    assetAta,
    receiptAta,
    marketData,
    reserveData,
    authority,
    program,
    pool: () => getKaminoPool(rpcFor(accounts), { reserve: usdGReserve, market }),
  };
}

function tokenAccount(
  mint: Address,
  amount: bigint,
  program: Address,
  fields: Partial<TokenArgs> = {},
) {
  return account(
    getTokenEncoder().encode({
      mint,
      owner: vault,
      amount,
      state: AccountState.Initialized,
      delegate: null,
      isNative: null,
      delegatedAmount: 0n,
      closeAuthority: null,
      extensions: null,
      ...fields,
    }),
    program,
  );
}

test("parses a reserve for its exact market, without replacing a valid link with USDC", () => {
  expect(matchKaminoPool(usdcReserve)).toEqual({
    kind: "reserve",
    selection: { reserve: usdcReserve },
  });
  for (const link of [url, `${url}/`, `${url}/?ref=jigs#details`])
    expect(matchKaminoPool(link)).toEqual({
      kind: "reserve",
      selection: { market: usdGMarket, reserve: usdGReserve },
    });
  expect(matchKaminoPool(`https://kamino.com/earn/lend/${usdcMarket}`)).toEqual({
    kind: "listing",
  });
  expect(matchKaminoPool("https://kamino.com/earn/lend?tab=lend")).toEqual({ kind: "listing" });
  for (const malformed of [
    `${url}/extra`,
    url.replace("kamino.com", "kamino.com.evil.test"),
    url.replace("https:", "http:"),
    url.replace("kamino.com", "evil.test@kamino.com"),
    `${usdGReserve}?ref=test`,
  ])
    expect(matchKaminoPool(malformed)).toBeNull();
});

test("verifies the reserve, mint programs and exact liquidity from on-chain state", async () => {
  const f = await fixture();
  await expect(f.pool()).resolves.toMatchObject({
    reserve: usdGReserve,
    market: usdGMarket,
    marketName: "Ethena Market",
    asset: { mint: usdg, program: TOKEN_2022_PROGRAM_ADDRESS, decimals: 6 },
    receipt: { mint: receiptsMint, program: TOKEN_PROGRAM_ADDRESS, decimals: 6 },
    marketAuthority: f.authority,
    supplyVault,
    liquidity,
    symbol: "USDG",
    url,
  });
  await expect(
    getKaminoPool(rpcFor(f.accounts), { reserve: usdGReserve, market: usdcMarket }),
  ).rejects.toThrow("does not belong");
  await expect(getKaminoPool(rpcFor(f.accounts), { reserve: usdGMarket })).rejects.toThrow(
    "This is a Kamino market",
  );
});

test.each([
  "truncated",
  "wrong program",
  "wrong discriminator",
  "wrong decimals",
  "wrong authority",
])("rejects a %s reserve layout", async (issue) => {
  const f = await fixture();
  if (issue === "wrong authority") {
    f.marketData[16] = 0;
    f.accounts.set(usdGMarket, account(f.marketData, klend));
  } else {
    let data = f.reserveData;
    if (issue === "truncated") data = data.slice(0, -1);
    if (issue === "wrong discriminator") data[0] = 0;
    if (issue === "wrong decimals") data[272] = 9;
    f.accounts.set(usdGReserve, account(data, issue === "wrong program" ? system : klend));
  }
  await expect(f.pool()).rejects.toThrow(/verify|decimals/);
});

test("rejects a reserve whose liquidity vault has a different authority", async () => {
  const f = await fixture();
  f.accounts.set(supplyVault, tokenAccount(usdg, liquidity, TOKEN_2022_PROGRAM_ADDRESS));
  await expect(f.pool()).rejects.toThrow(`Invalid Kamino token account: ${supplyVault}`);
});

test("names Kamino's Main Market the way Kamino does, not by its stored label", async () => {
  await expect((await fixture({ market: usdcMarket })).pool()).resolves.toMatchObject({
    marketName: "Main Market",
  });
});

test("rejects a Token-2022 mint with an active transfer hook", async () => {
  const extensions: ExtensionArgs[] = [
    { __kind: "TransferHook", authority: system, programId: klend },
  ];
  await expect((await fixture({ extensions })).pool()).rejects.toThrow("token extension");
});

test.each([4856, 4862, 5016])(
  "blocks direct supply but not redeem for a restriction at offset %s",
  async (offset) => {
    const f = await fixture();
    f.reserveData[offset] = offset === 5016 ? 0 : 1;
    f.accounts.set(usdGReserve, account(f.reserveData, klend));
    const pool = await f.pool();
    await expect(buildKaminoInstructions(pool, vault, "supply", 1n)).rejects.toThrow(
      "does not accept direct supply",
    );
    await expect(buildKaminoInstructions(pool, vault, "redeem", 1n)).resolves.toHaveLength(2);
  },
);

test("blocks redemption from a reserve with zero available liquidity", async () => {
  const f = await fixture();
  f.reserveData.set(u64(0n), 224);
  f.accounts.set(usdGReserve, account(f.reserveData, klend));
  const pool = await f.pool();
  await expect(buildKaminoInstructions(pool, vault, "redeem", 1n)).rejects.toThrow("no liquidity");
  await expect(buildKaminoInstructions(pool, vault, "supply", 1n)).resolves.toHaveLength(2);
});

test("keeps redeem available when Kamino requires an extra signer for supply", async () => {
  const f = await fixture();
  f.marketData.set(encodeAddress.encode(vault), 3400);
  f.marketData.set(u64(1n), 3432);
  f.accounts.set(usdGMarket, account(f.marketData, klend));
  const pool = await f.pool();
  await expect(buildKaminoInstructions(pool, vault, "supply", 1n)).rejects.toThrow(
    "extra permission",
  );
  await expect(buildKaminoInstructions(pool, vault, "redeem", 1n)).resolves.toHaveLength(2);
});

test("reads 9-decimal wrapped SOL and its 6-decimal receipts without counting native SOL", async () => {
  const f = await fixture({ mint: wsol, symbol: "SOL", decimals: 9 });
  const pool = await f.pool();
  expect(pool).toMatchObject({
    wrappedSol: true,
    symbol: "SOL",
    asset: { decimals: 9 },
    receipt: { decimals: 6 },
  });
  await expect(getKaminoPosition(rpcFor(f.accounts), vault, pool)).resolves.toEqual({
    assets: 0n,
    receipts: 0n,
  });
  f.accounts.set(
    f.assetAta,
    tokenAccount(wsol, liquidity, TOKEN_PROGRAM_ADDRESS, { isNative: 2_039_280n }),
  );
  await expect(getKaminoPosition(rpcFor(f.accounts), vault, pool)).resolves.toEqual({
    assets: liquidity,
    receipts: 0n,
  });
});

test.each([
  "wrong token program",
  "wrong mint",
  "wrong owner",
  "frozen",
  "delegate",
  "close authority",
  "wrong encoding",
])("rejects an existing vault ATA with %s", async (issue) => {
  const f = await fixture();
  const fields: Partial<TokenArgs> =
    issue === "wrong owner"
      ? { owner: usdc }
      : issue === "frozen"
        ? { state: AccountState.Frozen }
        : issue === "delegate"
          ? { delegate: usdc, delegatedAmount: 1n }
          : issue === "close authority"
            ? { closeAuthority: usdc }
            : {};
  const bad = tokenAccount(
    issue === "wrong mint" ? usdc : usdg,
    1n,
    issue === "wrong token program" ? TOKEN_PROGRAM_ADDRESS : TOKEN_2022_PROGRAM_ADDRESS,
    fields,
  );
  if (issue === "wrong encoding") bad.data[1] = "base58";
  f.accounts.set(f.assetAta, bad);
  await expect(getKaminoPosition(rpcFor(f.accounts), vault, await f.pool())).rejects.toThrow(
    "Invalid Kamino token account",
  );
});

const { READONLY, READONLY_SIGNER, WRITABLE, WRITABLE_SIGNER } = AccountRole;

test.each(["supply", "redeem"] as const)(
  "builds the exact USDG %s instruction with legacy receipts and Token-2022 liquidity",
  async (action) => {
    const f = await fixture();
    const pool = await f.pool();
    f.accounts.set(
      f.assetAta,
      tokenAccount(usdg, liquidity, TOKEN_2022_PROGRAM_ADDRESS, {
        extensions: [{ __kind: "ImmutableOwner" }],
      }),
    );
    f.accounts.set(f.receiptAta, tokenAccount(receiptsMint, 10n, TOKEN_PROGRAM_ADDRESS));
    await expect(getKaminoPosition(rpcFor(f.accounts), vault, pool)).resolves.toEqual({
      assets: liquidity,
      receipts: 10n,
    });
    const [create, lend] = await buildKaminoInstructions(
      pool,
      vault,
      action,
      0x0807_0605_0403_0201n,
    );
    const supply = action === "supply";
    const from = supply ? f.assetAta : f.receiptAta;
    const to = supply ? f.receiptAta : f.assetAta;
    expect(create?.programAddress).toBe("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
    expect(create?.accounts?.map(({ address: key, role }) => [key, role])).toEqual([
      [vault, WRITABLE_SIGNER],
      [to, WRITABLE],
      [vault, READONLY],
      [supply ? receiptsMint : usdg, READONLY],
      [system, READONLY],
      [supply ? TOKEN_PROGRAM_ADDRESS : TOKEN_2022_PROGRAM_ADDRESS, READONLY],
    ]);
    expect(lend?.programAddress).toBe(klend);
    expect(lend?.data).toEqual(
      Uint8Array.of(
        ...(supply
          ? [169, 201, 30, 126, 6, 205, 102, 68]
          : [234, 117, 181, 125, 185, 142, 220, 29]),
        1,
        2,
        3,
        4,
        5,
        6,
        7,
        8,
      ),
    );
    expect(lend?.accounts?.map(({ address: key, role }) => [key, role])).toEqual([
      [vault, READONLY_SIGNER],
      ...(supply
        ? [
            [usdGReserve, WRITABLE],
            [usdGMarket, READONLY],
          ]
        : [
            [usdGMarket, READONLY],
            [usdGReserve, WRITABLE],
          ]),
      [f.authority, READONLY],
      [usdg, READONLY],
      ...(supply
        ? [
            [supplyVault, WRITABLE],
            [receiptsMint, WRITABLE],
          ]
        : [
            [receiptsMint, WRITABLE],
            [supplyVault, WRITABLE],
          ]),
      [from, WRITABLE],
      [to, WRITABLE],
      [TOKEN_PROGRAM_ADDRESS, READONLY],
      [TOKEN_2022_PROGRAM_ADDRESS, READONLY],
      ["Sysvar1nstructions1111111111111111111111111", READONLY],
    ]);
  },
);

test.each([-1n, 0n, 1n << 64n])(
  "rejects out-of-range amount %s before encoding",
  async (amount) => {
    await expect(
      buildKaminoInstructions(await (await fixture()).pool(), vault, "supply", amount),
    ).rejects.toThrow("positive u64");
  },
);
