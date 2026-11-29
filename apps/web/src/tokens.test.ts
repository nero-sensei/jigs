import { expect, test } from "vite-plus/test";
import { parseTokens } from "./tokens.ts";

test("reads symbol, name and icon per mint", () => {
  const tokens = parseTokens([
    { id: "A", symbol: "USDC", name: "USD Coin", icon: "https://x/usdc.webp" },
    { id: "B", symbol: "BONK" },
  ]);
  expect(tokens.get("A")).toEqual({
    symbol: "USDC",
    name: "USD Coin",
    icon: "https://x/usdc.webp",
  });
  expect(tokens.get("B")).toEqual({ symbol: "BONK", name: "BONK", icon: null });
});

test("drops entries it cannot trust instead of failing", () => {
  const tokens = parseTokens([
    null,
    { id: 1, symbol: "X" },
    { id: "C" },
    { id: "D", symbol: "D", icon: "javascript:alert(1)" },
  ]);
  expect([...tokens.keys()]).toEqual(["D"]);
  expect(tokens.get("D")?.icon).toBeNull();
});

test("ignores a response that is not a list", () => {
  expect(parseTokens({ error: "rate limited" }).size).toBe(0);
});
