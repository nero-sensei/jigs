import { useEffect, useState } from "react";

export interface TokenInfo {
  symbol: string;
  name: string;
  icon: string | null;
}

const URL = "https://lite-api.jup.ag/tokens/v2/search?query=";
const CHUNK = 100;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export function parseTokens(body: unknown): Map<string, TokenInfo> {
  const tokens = new Map<string, TokenInfo>();
  if (!Array.isArray(body)) return tokens;
  for (const item of body) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.symbol !== "string") continue;
    tokens.set(item.id, {
      symbol: item.symbol,
      name: typeof item.name === "string" ? item.name : item.symbol,
      icon: typeof item.icon === "string" && item.icon.startsWith("https://") ? item.icon : null,
    });
  }
  return tokens;
}

async function fetchTokens(mints: string[]): Promise<Map<string, TokenInfo>> {
  const tokens = new Map<string, TokenInfo>();
  for (let start = 0; start < mints.length; start += CHUNK) {
    try {
      const response = await fetch(URL + mints.slice(start, start + CHUNK).join(","));
      if (!response.ok) continue;
      for (const [mint, token] of parseTokens(await response.json())) tokens.set(mint, token);
    } catch {}
  }
  return tokens;
}

export function useTokens(mints: string[]): Map<string, TokenInfo> {
  const [tokens, setTokens] = useState<Map<string, TokenInfo>>(new Map());
  const key = [...new Set(mints)].toSorted().join(",");
  useEffect(() => {
    let live = true;
    if (key) {
      void fetchTokens(key.split(",")).then((found) => {
        if (live) setTokens(found);
      });
    }
    return () => {
      live = false;
    };
  }, [key]);
  return tokens;
}
