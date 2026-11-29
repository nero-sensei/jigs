import { lamports } from "@solana/kit";
import { expect, test } from "vite-plus/test";
import { accounts, sol } from "./format.ts";

test("never shows more SOL than comes back", () => {
  expect(sol(lamports(614_799_999n))).toBe("0.6147");
  expect(sol(lamports(99_999n))).toBe("0.0000");
});

test("groups thousands", () => {
  expect(sol(lamports(1_234_500_000_000n))).toBe("1,234.5000");
  expect(accounts(1_081)).toBe("1,081 accounts");
});

test("says account for one", () => {
  expect(accounts(1)).toBe("1 account");
});
