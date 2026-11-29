import { useEffect, useState } from "preact/hooks";
import { isRecord } from "./json.ts";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const URL = `https://lite-api.jup.ag/price/v3?ids=${SOL_MINT}`;

// micro-dollars per SOL
export function parsePrice(body: unknown): bigint | null {
  const entry = isRecord(body) ? body[SOL_MINT] : null;
  const price = isRecord(entry) ? entry.usdPrice : null;
  return typeof price === "number" && Number.isFinite(price) && price > 0
    ? BigInt(Math.round(price * 1e6))
    : null;
}

export function useSolPrice(): bigint | null {
  const [price, setPrice] = useState<bigint | null>(null);
  useEffect(() => {
    let live = true;
    void fetch(URL)
      .then(async (response) => (response.ok ? parsePrice(await response.json()) : null))
      .then((next) => {
        if (live && next !== null) setPrice(next);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return price;
}
