import { useEffect, useState } from "react";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const URL = `https://lite-api.jup.ag/price/v3?ids=${SOL_MINT}`;
const REFRESH_MS = 60_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export function parsePrice(body: unknown): number | null {
  const entry = isRecord(body) ? body[SOL_MINT] : null;
  const price = isRecord(entry) ? entry.usdPrice : null;
  return typeof price === "number" && Number.isFinite(price) && price > 0 ? price : null;
}

export function useSolPrice(): number | null {
  const [price, setPrice] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    async function load() {
      try {
        const response = await fetch(URL);
        const next = parsePrice(response.ok ? await response.json() : null);
        if (live && next !== null) setPrice(next);
      } catch {}
    }
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  return price;
}
