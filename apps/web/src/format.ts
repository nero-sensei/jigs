import { type Lamports, formatDecimalFixedPoint, lamportsToSol } from "@solana/kit";

const sol4 = new Intl.NumberFormat("en", {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
  roundingMode: "floor",
});

const sol6 = new Intl.NumberFormat("en", {
  minimumFractionDigits: 6,
  maximumFractionDigits: 6,
  roundingMode: "floor",
});

export const sol = (value: Lamports) => formatDecimalFixedPoint(sol4, lamportsToSol(value));
export const solPrecise = (value: Lamports) => formatDecimalFixedPoint(sol6, lamportsToSol(value));
export const count = (value: number) => value.toLocaleString("en");
export const accounts = (value: number) =>
  `${count(value)} ${value === 1 ? "account" : "accounts"}`;
