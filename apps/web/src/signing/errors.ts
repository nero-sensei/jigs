import {
  SOLANA_ERROR__BLOCK_HEIGHT_EXCEEDED,
  SOLANA_ERROR__FAILED_TO_SEND_TRANSACTION,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SOLANA_ERROR__TRANSACTION__FAILED_WHEN_SIMULATING_TO_ESTIMATE_COMPUTE_LIMIT,
  SOLANA_ERROR__TRANSACTION__FAILED_WHEN_SIMULATING_TO_ESTIMATE_RESOURCE_LIMITS,
  SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT,
  type SolanaErrorCode,
  type Signature,
  isSignature,
  isSolanaError,
  signature,
} from "@solana/kit";

const FIRST_INSTRUCTION_ERROR = 4_615_000;
const LAST_INSTRUCTION_ERROR = 4_615_999;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function chain(error: unknown): unknown[] {
  const errors: unknown[] = [];
  for (let current = error; current !== undefined && errors.length < 8;) {
    errors.push(current);
    current = current instanceof Error ? current.cause : undefined;
  }
  return errors;
}

function rejectedByUser(error: unknown): boolean {
  if (isSolanaError(error)) return false;
  if (isRecord(error) && error.code === 4001) return true;
  return error instanceof Error && /reject|denied|cancel/i.test(`${error.name} ${error.message}`);
}

export function friendlyError(error: unknown): string {
  const errors = chain(error);
  const has = (...codes: SolanaErrorCode[]) =>
    errors.some((item) => codes.some((code) => isSolanaError(item, code)));

  if (errors.some(rejectedByUser)) {
    return "Signature cancelled in your wallet. Continue when you are ready.";
  }
  if (
    has(
      SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
      SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT,
      SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND,
    )
  ) {
    return "Not enough SOL for the network fee. Add a little SOL and continue.";
  }
  if (
    has(SOLANA_ERROR__BLOCK_HEIGHT_EXCEEDED, SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND)
  ) {
    return "The network did not confirm in time. Continue to try this signature again.";
  }
  const instructionFailed = errors.some(
    (item) =>
      isSolanaError(item) &&
      item.context.__code >= FIRST_INSTRUCTION_ERROR &&
      item.context.__code <= LAST_INSTRUCTION_ERROR,
  );
  if (
    instructionFailed ||
    has(
      SOLANA_ERROR__TRANSACTION__FAILED_WHEN_SIMULATING_TO_ESTIMATE_RESOURCE_LIMITS,
      SOLANA_ERROR__TRANSACTION__FAILED_WHEN_SIMULATING_TO_ESTIMATE_COMPUTE_LIMIT,
      SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
    )
  ) {
    return "These accounts changed since the scan. Scan again to refresh them.";
  }
  return "This signature did not go through. Scan again to see what is left.";
}

export function sentSignature(error: unknown): Signature | null {
  if (!isSolanaError(error, SOLANA_ERROR__FAILED_TO_SEND_TRANSACTION)) return null;
  const result = error.context.transactionPlanResult;
  const value = isRecord(result) && isRecord(result.context) ? result.context.signature : undefined;
  return typeof value === "string" && isSignature(value) ? signature(value) : null;
}
