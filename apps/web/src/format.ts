import { type Lamports, formatDecimalFixedPoint, lamportsToSol } from "@solana/kit";

const sol4 = new Intl.NumberFormat("en", {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
  roundingMode: "floor",
});

export const sol = (value: Lamports) => formatDecimalFixedPoint(sol4, lamportsToSol(value));
export const accounts = (count: number) =>
  `${count.toLocaleString("en")} ${count === 1 ? "account" : "accounts"}`;
