import {
  AccountRole,
  type Address,
  type EncodedAccount,
  type GetAccountInfoApi,
  type Instruction,
  type Rpc,
  address,
  containsBytes,
  createNoopSigner,
  fetchEncodedAccount,
  getAddressDecoder,
  getAddressEncoder,
  getBase64Encoder,
  getProgramDerivedAddress,
  getU64Decoder,
  getU64Encoder,
  isAddress,
  isSome,
} from "@solana/kit";
import {
  AccountState,
  type Extension,
  TOKEN_2022_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getMintDecoder,
  getTokenDecoder,
  getTokenSize,
} from "@solana-program/token-2022";

const PROGRAM = address("KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD");
const MAIN_MARKET = address("7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF");
const WRAPPED_SOL = address("So11111111111111111111111111111111111111112");
const SYSTEM = "11111111111111111111111111111111";
const INSTRUCTIONS_SYSVAR = address("Sysvar1nstructions1111111111111111111111111");
const LEND_URL = "https://kamino.com/earn/lend";
const RESERVE_DISCRIMINATOR = Uint8Array.of(43, 242, 204, 202, 26, 247, 59, 127);
const MARKET_DISCRIMINATOR = Uint8Array.of(246, 114, 50, 98, 72, 157, 28, 120);
const RESERVE_CONFIG_OFFSET = 4856;
const MINT_SIZE = 82;

export type KaminoSelection = { reserve: Address; market?: Address };

export class KaminoError extends Error {}

type TokenProgram = typeof TOKEN_PROGRAM_ADDRESS | typeof TOKEN_2022_PROGRAM_ADDRESS;

type TokenAccountKind = { mint: Address; program: TokenProgram };

export function matchKaminoPool(
  input: string,
): { kind: "reserve"; selection: KaminoSelection } | { kind: "listing" } | null {
  const [path = ""] = input.split(/[?#]/, 1);
  const link = path.replace(/\/$/, "");
  if (isAddress(input)) return { kind: "reserve", selection: { reserve: input } };
  if (link === LEND_URL) return { kind: "listing" };
  if (link.startsWith(`${LEND_URL}/`)) {
    const [market, reserve, extra] = link.slice(LEND_URL.length + 1).split("/");
    if (market && isAddress(market) && extra === undefined) {
      if (reserve === undefined) return { kind: "listing" };
      if (isAddress(reserve)) return { kind: "reserve", selection: { market, reserve } };
    }
  }
  return null;
}

function hasLayout(account: EncodedAccount, length: number, discriminator: Uint8Array) {
  return (
    account.programAddress === PROGRAM &&
    !account.executable &&
    account.data.length === length &&
    containsBytes(account.data, discriminator, 0)
  );
}

function label(data: EncodedAccount["data"], offset: number) {
  const text = new TextDecoder()
    .decode(data.slice(offset, offset + 32))
    .split("\0", 1)[0]
    ?.trim();
  return text && /^[ -~]+$/.test(text) ? text : null;
}

function supportsMintExtension(extension: Extension) {
  switch (extension.__kind) {
    case "ConfidentialTransferFee":
    case "MintCloseAuthority":
    case "MetadataPointer":
    case "PermanentDelegate":
    case "TokenMetadata":
      return true;
    case "TransferFeeConfig":
      return (
        extension.olderTransferFee.transferFeeBasisPoints === 0 &&
        extension.newerTransferFee.transferFeeBasisPoints === 0
      );
    case "TransferHook":
      return extension.programId === SYSTEM;
    case "ConfidentialTransferMint":
      return !extension.autoApproveNewAccounts;
    case "DefaultAccountState":
      return extension.state === AccountState.Initialized;
    case "PausableConfig":
      return !extension.paused;
    default:
      return false;
  }
}

function readMint(account: EncodedAccount, program: TokenProgram) {
  if (
    account.programAddress !== program ||
    account.executable ||
    (program === TOKEN_PROGRAM_ADDRESS
      ? account.data.length !== MINT_SIZE
      : account.data.length < MINT_SIZE)
  )
    throw new KaminoError("Kamino mint does not match its token program.");
  const mint = getMintDecoder().decode(account.data);
  if (!mint.isInitialized) throw new KaminoError("Kamino mint is not initialized.");
  if (isSome(mint.extensions) && !mint.extensions.value.every(supportsMintExtension))
    throw new KaminoError("This reserve uses a token extension Jigs cannot handle safely.");
  return mint;
}

export async function getKaminoPool(
  rpc: Rpc<GetAccountInfoApi>,
  selection: KaminoSelection,
  abortSignal?: AbortSignal,
) {
  const config = {
    commitment: "confirmed",
    ...(abortSignal ? { abortSignal } : {}),
  } satisfies Parameters<typeof fetchEncodedAccount>[2];
  const reserve = await fetchEncodedAccount(rpc, selection.reserve, config);
  if (reserve.exists && hasLayout(reserve, 4664, MARKET_DISCRIMINATOR))
    throw new KaminoError("This is a Kamino market. Open a pool and paste its reserve link.");
  const u64 = getU64Decoder();
  if (
    !reserve.exists ||
    !hasLayout(reserve, 8624, RESERVE_DISCRIMINATOR) ||
    u64.decode(reserve.data, 8) !== 1n
  )
    throw new KaminoError("Could not verify this as a Kamino lending reserve.");

  const pubkey = getAddressDecoder();
  const market = pubkey.decode(reserve.data, 32);
  if (selection.market && selection.market !== market)
    throw new KaminoError("The reserve does not belong to the market in this link.");
  const liquidityMint = pubkey.decode(reserve.data, 128);
  const supplyVault = pubkey.decode(reserve.data, 160);
  const receiptMint = pubkey.decode(reserve.data, 2560);
  const program = pubkey.decode(reserve.data, 408);
  const liquidityProgram =
    program === TOKEN_PROGRAM_ADDRESS
      ? TOKEN_PROGRAM_ADDRESS
      : program === TOKEN_2022_PROGRAM_ADDRESS
        ? TOKEN_2022_PROGRAM_ADDRESS
        : null;
  if (!liquidityProgram) throw new KaminoError("This reserve uses an unsupported token program.");

  const [marketAuthority, bump] = await getProgramDerivedAddress({
    programAddress: PROGRAM,
    seeds: ["lma", getAddressEncoder().encode(market)],
  });
  const [marketAccount, liquidityAccount, receiptAccount, vaultBalance] = await Promise.all([
    fetchEncodedAccount(rpc, market, config),
    fetchEncodedAccount(rpc, liquidityMint, config),
    fetchEncodedAccount(rpc, receiptMint, config),
    readTokenBalance(
      rpc,
      supplyVault,
      marketAuthority,
      { mint: liquidityMint, program: liquidityProgram },
      abortSignal,
    ),
  ]);
  if (
    !marketAccount.exists ||
    !hasLayout(marketAccount, 4664, MARKET_DISCRIMINATOR) ||
    u64.decode(marketAccount.data, 16) !== BigInt(bump)
  )
    throw new KaminoError("Could not verify the Kamino lending market.");
  if (marketAccount.data[122] || reserve.data[RESERVE_CONFIG_OFFSET + 8])
    throw new KaminoError("Kamino has paused this reserve or market.");
  if (!liquidityAccount.exists || !receiptAccount.exists)
    throw new KaminoError("A mint for this Kamino reserve is missing.");

  const liquidity = readMint(liquidityAccount, liquidityProgram);
  const receipt = readMint(receiptAccount, TOKEN_PROGRAM_ADDRESS);
  if (
    u64.decode(reserve.data, 272) !== BigInt(liquidity.decimals) ||
    !isSome(receipt.mintAuthority) ||
    receipt.mintAuthority.value !== marketAuthority
  )
    throw new KaminoError("This reserve's mint decimals or authority did not match.");

  if (vaultBalance === null)
    throw new KaminoError("The Kamino reserve's liquidity vault is missing.");

  const permissionedDeposit =
    pubkey.decode(marketAccount.data, 3400) !== SYSTEM &&
    ((u64.decode(marketAccount.data, 3432) |
      u64.decode(reserve.data, RESERVE_CONFIG_OFFSET + 944)) &
      1n) !==
      0n;
  const supplyIssue = permissionedDeposit
    ? "Kamino requires extra permission to supply to this reserve."
    : reserve.data[RESERVE_CONFIG_OFFSET] === 1 ||
        reserve.data[RESERVE_CONFIG_OFFSET + 6] ||
        u64.decode(reserve.data, RESERVE_CONFIG_OFFSET + 160) === 0n
      ? "This reserve does not accept direct supply."
      : null;
  return {
    reserve: reserve.address,
    market,
    marketAuthority,
    marketName: market === MAIN_MARKET ? "Main Market" : label(marketAccount.data, 3248),
    asset: { mint: liquidityMint, program: liquidityProgram, decimals: liquidity.decimals },
    receipt: { mint: receiptMint, program: TOKEN_PROGRAM_ADDRESS, decimals: receipt.decimals },
    symbol: label(reserve.data, RESERVE_CONFIG_OFFSET + 176),
    wrappedSol: liquidityMint === WRAPPED_SOL,
    issuerDelegate:
      isSome(liquidity.extensions) &&
      liquidity.extensions.value.some(
        (extension) => extension.__kind === "PermanentDelegate" && extension.delegate !== SYSTEM,
      ),
    supplyVault,
    liquidity: u64.decode(reserve.data, 224),
    supplyIssue,
    url: `${LEND_URL}/${market}/${reserve.address}`,
  };
}

export type KaminoPool = Awaited<ReturnType<typeof getKaminoPool>>;

async function vaultTokenAddress(vault: Address, token: TokenAccountKind): Promise<Address> {
  const [ata] = await findAssociatedTokenPda({
    owner: vault,
    mint: token.mint,
    tokenProgram: token.program,
  });
  return ata;
}

async function readTokenBalance(
  rpc: Rpc<GetAccountInfoApi>,
  tokenAccount: Address,
  owner: Address,
  token: TokenAccountKind,
  abortSignal?: AbortSignal,
) {
  const account: unknown = (
    await rpc
      .getAccountInfo(tokenAccount, { commitment: "confirmed", encoding: "base64" })
      .send(abortSignal ? { abortSignal } : undefined)
  ).value;
  if (account === null) return null;

  const invalid = () => new KaminoError(`Invalid Kamino token account: ${tokenAccount}`);
  if (
    typeof account !== "object" ||
    !("owner" in account) ||
    account.owner !== token.program ||
    !("executable" in account) ||
    account.executable !== false ||
    !("data" in account) ||
    !Array.isArray(account.data) ||
    account.data[1] !== "base64" ||
    typeof account.data[0] !== "string"
  )
    throw invalid();

  const data = getBase64Encoder().encode(account.data[0]);
  if (
    token.program === TOKEN_PROGRAM_ADDRESS
      ? data.length !== getTokenSize()
      : data.length < getTokenSize()
  )
    throw invalid();
  const decoded = getTokenDecoder().decode(data);
  if (
    decoded.owner !== owner ||
    decoded.mint !== token.mint ||
    decoded.state !== AccountState.Initialized ||
    isSome(decoded.isNative) !== (token.mint === WRAPPED_SOL) ||
    (isSome(decoded.delegate) && decoded.delegatedAmount !== 0n) ||
    (isSome(decoded.closeAuthority) && decoded.closeAuthority.value !== owner)
  )
    throw invalid();
  if (
    isSome(decoded.extensions) &&
    decoded.extensions.value.some(
      (extension) =>
        extension.__kind !== "ImmutableOwner" &&
        extension.__kind !== "TransferFeeAmount" &&
        extension.__kind !== "ConfidentialTransferFeeAmount" &&
        extension.__kind !== "PausableAccount" &&
        !(extension.__kind === "TransferHookAccount" && !extension.transferring),
    )
  )
    throw new KaminoError("A token account for this action has an unsupported extension.");
  return decoded.amount;
}

export async function getKaminoPosition(
  rpc: Rpc<GetAccountInfoApi>,
  vault: Address,
  pool: KaminoPool,
  abortSignal?: AbortSignal,
) {
  const [assets, receipts] = await Promise.all(
    [pool.asset, pool.receipt].map(async (token) =>
      readTokenBalance(rpc, await vaultTokenAddress(vault, token), vault, token, abortSignal),
    ),
  );
  return { assets: assets ?? 0n, receipts: receipts ?? 0n };
}

export async function buildKaminoInstructions(
  pool: KaminoPool,
  vault: Address,
  action: "supply" | "redeem",
  amount: bigint,
): Promise<readonly Instruction[]> {
  if (amount <= 0n || amount > 0xffff_ffff_ffff_ffffn)
    throw new KaminoError("Kamino amount must be a positive u64");
  const supply = action === "supply";
  if (supply && pool.supplyIssue) throw new KaminoError(pool.supplyIssue);
  if (!supply && pool.liquidity === 0n)
    throw new KaminoError("This reserve has no liquidity for direct redemption.");

  const [assetAccount, receiptAccount] = await Promise.all([
    vaultTokenAddress(vault, pool.asset),
    vaultTokenAddress(vault, pool.receipt),
  ]);
  const source = supply ? assetAccount : receiptAccount;
  const destination = supply ? receiptAccount : assetAccount;
  const output = supply ? pool.receipt : pool.asset;
  const createDestination = getCreateAssociatedTokenIdempotentInstruction({
    payer: createNoopSigner(vault),
    owner: vault,
    ata: destination,
    mint: output.mint,
    tokenProgram: output.program,
  });

  const market = { address: pool.market, role: AccountRole.READONLY };
  const reserve = { address: pool.reserve, role: AccountRole.WRITABLE };
  const liquiditySupply = { address: pool.supplyVault, role: AccountRole.WRITABLE };
  const collateralMint = { address: pool.receipt.mint, role: AccountRole.WRITABLE };
  const discriminator = supply
    ? [169, 201, 30, 126, 6, 205, 102, 68]
    : [234, 117, 181, 125, 185, 142, 220, 29];
  return [
    createDestination,
    {
      programAddress: PROGRAM,
      accounts: [
        { address: vault, role: AccountRole.READONLY_SIGNER },
        ...(supply ? [reserve, market] : [market, reserve]),
        { address: pool.marketAuthority, role: AccountRole.READONLY },
        { address: pool.asset.mint, role: AccountRole.READONLY },
        ...(supply ? [liquiditySupply, collateralMint] : [collateralMint, liquiditySupply]),
        { address: source, role: AccountRole.WRITABLE },
        { address: destination, role: AccountRole.WRITABLE },
        { address: pool.receipt.program, role: AccountRole.READONLY },
        { address: pool.asset.program, role: AccountRole.READONLY },
        { address: INSTRUCTIONS_SYSVAR, role: AccountRole.READONLY },
      ],
      data: Uint8Array.of(...discriminator, ...getU64Encoder().encode(amount)),
    },
  ];
}
