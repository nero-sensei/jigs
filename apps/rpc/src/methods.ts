const ALLOWED = new Set([
  "getBalance",
  "getEpochInfo",
  "getLatestBlockhash",
  "getMinimumBalanceForRentExemption",
  "getProgramAccounts",
  "getSignatureStatuses",
  "getSignaturesForAddress",
  "getTokenAccountsByOwner",
  "sendTransaction",
  "simulateTransaction",
]);

const CCTP_PROGRAMS = new Set([
  "CCTPmbSD7gX1bxKPAmg77w8oFzNFpaQiQUWD43TKaecd",
  "CCTPV2Sm4AdWt5296sk4P66VBZ7bEhcARwFaaS9YPbeC",
]);
const RENT_PAYER_OFFSET = 8;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isRentPayerFilter = (filter: unknown) =>
  isRecord(filter) &&
  isRecord(filter.memcmp) &&
  filter.memcmp.offset === RENT_PAYER_OFFSET &&
  typeof filter.memcmp.bytes === "string" &&
  ADDRESS.test(filter.memcmp.bytes);

function isWalletScan(params: unknown): boolean {
  if (!Array.isArray(params)) return false;
  const [program, config]: unknown[] = params;
  return (
    typeof program === "string" &&
    CCTP_PROGRAMS.has(program) &&
    isRecord(config) &&
    Array.isArray(config.filters) &&
    config.filters.some(isRentPayerFilter)
  );
}

export function isAllowed(call: unknown): call is { method: string } {
  if (!isRecord(call) || typeof call.method !== "string" || !ALLOWED.has(call.method)) return false;
  return call.method !== "getProgramAccounts" || isWalletScan(call.params);
}
