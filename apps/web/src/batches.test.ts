import type { Reclaim } from "@jigs/rent";
import { type Address, getAddressDecoder, lamports } from "@solana/kit";
import { expect, test } from "vite-plus/test";
import { toBatches } from "./batches.ts";

const addressOf = (seed: number): Address =>
  getAddressDecoder().decode(new Uint8Array(32).fill(seed));
const reclaim = (seed: number, amount: bigint): Reclaim => ({
  address: addressOf(seed),
  program: addressOf(99),
  mint: addressOf(98),
  action: "close",
  lamports: lamports(amount),
});
const instruction = (seed: number) => ({
  programAddress: addressOf(99),
  accounts: [{ address: addressOf(seed), role: 1 }],
});
const budget = { programAddress: addressOf(97) };

test("sums what each signature returns from the accounts it touches", () => {
  const batches = toBatches(
    [
      { instructions: [budget, instruction(1), instruction(2)] },
      { instructions: [instruction(3)] },
    ] as never[],
    [reclaim(1, 100n), reclaim(2, 50n), reclaim(3, 7n)],
  );
  expect(batches.map((batch) => batch.lamports)).toEqual([150n, 7n]);
});

test("ignores instructions that are not reclaims", () => {
  const [batch] = toBatches([{ instructions: [budget, instruction(5)] }] as never[], [
    reclaim(1, 100n),
  ]);
  expect(batch?.lamports).toBe(0n);
});
