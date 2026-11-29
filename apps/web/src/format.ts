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
const dollars = new Intl.NumberFormat("en", { style: "currency", currency: "USD" });

export function usd(value: Lamports, price: number): string {
  const cents = (value * BigInt(Math.round(price * 1e6))) / 10n ** 13n;
  return cents === 0n && value > 0n ? "<$0.01" : dollars.format(Number(cents) / 100);
}

export const count = (value: number) => value.toLocaleString("en");
export const accounts = (value: number) =>
  `${count(value)} ${value === 1 ? "account" : "accounts"}`;
export const short = (value: string) => `${value.slice(0, 4)}…${value.slice(-4)}`;
