import { type Address, getAddressDecoder, lamports } from "@solana/kit";
import { expect, test } from "vite-plus/test";
import { landing, toBatches } from "./batches.ts";

const addressOf = (seed: number): Address =>
  getAddressDecoder().decode(new Uint8Array(32).fill(seed));
const item = (seed: number, amount: bigint) => ({
  address: addressOf(seed),
  lamports: lamports(amount),
});
const instruction = (...seeds: number[]) => ({
  programAddress: addressOf(99),
  accounts: seeds.map((seed) => ({ address: addressOf(seed), role: 1 })),
});
const budget = { programAddress: addressOf(97) };

test("sums what each signature returns from the accounts it touches", () => {
  const batches = toBatches(
    [
      { instructions: [budget, instruction(1), instruction(2)] },
      { instructions: [instruction(3)] },
    ] as never[],
    [item(1, 100n), item(2, 50n), item(3, 7n)],
  );
  expect(batches.map((batch) => batch.lamports)).toEqual([150n, 7n]);
});

test("finds the reclaimed account behind the payer and other accounts", () => {
  const [batch] = toBatches(
    [{ instructions: [instruction(50, 60, 1), instruction(50, 60, 2)] }] as never[],
    [item(1, 100n), item(2, 50n)],
  );
  expect(batch?.lamports).toBe(150n);
});

test("counts each instruction once even when it touches two listed accounts", () => {
  const [batch] = toBatches([{ instructions: [instruction(1, 2)] }] as never[], [
    item(1, 100n),
    item(2, 50n),
  ]);
  expect(batch?.lamports).toBe(100n);
});

test("ignores instructions that are not reclaims", () => {
  const [batch] = toBatches([{ instructions: [budget, instruction(5)] }] as never[], [
    item(1, 100n),
  ]);
  expect(batch?.lamports).toBe(0n);
});

test.each([
  [null, "missing"],
  [{ err: { InstructionError: [0, "Custom"] }, confirmationStatus: "confirmed" }, "missing"],
  [{ err: null, confirmationStatus: "processed" }, "pending"],
  [{ err: null, confirmationStatus: "confirmed" }, "landed"],
  [{ err: null, confirmationStatus: "finalized" }, "landed"],
  [{ err: null, confirmationStatus: null }, "landed"],
] as const)("reads a signature status as %j -> %s", (status, expected) => {
  expect(landing(status)).toBe(expected);
});
