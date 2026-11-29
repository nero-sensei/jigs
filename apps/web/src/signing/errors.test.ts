import {
  SOLANA_ERROR__BLOCK_HEIGHT_EXCEEDED,
  SOLANA_ERROR__FAILED_TO_SEND_TRANSACTION,
  SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM,
  SOLANA_ERROR__TRANSACTION__FAILED_WHEN_SIMULATING_TO_ESTIMATE_RESOURCE_LIMITS,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
  SolanaError,
} from "@solana/kit";
import { describe, expect, test } from "vite-plus/test";
import { friendlyError, sentSignature } from "./errors.ts";

const SIGNATURE = "5".repeat(88);

const failedSend = (cause: unknown, signature?: string) =>
  new SolanaError(SOLANA_ERROR__FAILED_TO_SEND_TRANSACTION, {
    cause,
    causeMessage: "",
    transactionPlanResult: { context: signature ? { signature } : {} },
  });

describe("friendlyError", () => {
  test.each([
    ["a wallet rejection", failedSend(new Error("User rejected the request.")), /cancelled/],
    ["a 4001 rejection object", failedSend({ code: 4001 }), /cancelled/],
    [
      "a failed simulation",
      failedSend(
        new SolanaError(
          SOLANA_ERROR__TRANSACTION__FAILED_WHEN_SIMULATING_TO_ESTIMATE_RESOURCE_LIMITS,
          {} as never,
        ),
      ),
      /changed since the check/,
    ],
    [
      "a program error",
      failedSend(new SolanaError(SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM, { code: 17, index: 0 })),
      /changed since the check/,
    ],
    [
      "no SOL for fees",
      failedSend(new SolanaError(SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE)),
      /network fee/,
    ],
    [
      "an expired blockhash",
      failedSend(
        new SolanaError(SOLANA_ERROR__BLOCK_HEIGHT_EXCEEDED, {
          currentBlockHeight: 2n,
          lastValidBlockHeight: 1n,
        }),
      ),
      /did not confirm/,
    ],
    ["anything else", { weird: 1n }, /did not go through/],
  ])("explains %s", (_label, error, expected) => {
    expect(friendlyError(error)).toMatch(expected);
  });

  test("does not mistake a Solana error mentioning cancel for a wallet rejection", () => {
    const error = failedSend(
      new SolanaError(SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE),
    );
    expect(friendlyError(error)).not.toMatch(/cancelled/);
  });
});

describe("sentSignature", () => {
  test("finds the signature of a transaction that was sent before the error", () => {
    expect(sentSignature(failedSend(new Error("socket closed"), SIGNATURE))).toBe(SIGNATURE);
  });

  test("returns null when nothing was sent", () => {
    expect(sentSignature(failedSend(new Error("User rejected the request.")))).toBeNull();
    expect(sentSignature(new Error("plain"))).toBeNull();
    expect(sentSignature(failedSend(new Error("x"), "not-a-signature"))).toBeNull();
  });
});
