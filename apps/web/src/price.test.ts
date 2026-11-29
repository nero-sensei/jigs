import { expect, test } from "vite-plus/test";
import { parsePrice } from "./price.ts";

const SOL_MINT = "So11111111111111111111111111111111111111112";

test("reads the SOL price from Jupiter's response", () => {
  expect(parsePrice({ [SOL_MINT]: { usdPrice: 70.78 } })).toBe(70_780_000n);
});

test.each([
  null,
  {},
  { [SOL_MINT]: {} },
  { [SOL_MINT]: { usdPrice: "70" } },
  { [SOL_MINT]: { usdPrice: 0 } },
  { [SOL_MINT]: { usdPrice: Number.NaN } },
])("ignores a response it cannot trust: %j", (body) => {
  expect(parsePrice(body)).toBeNull();
});
