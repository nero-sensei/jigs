import { useEffect, useState } from "preact/hooks";
import { isRecord } from "./json.ts";

export interface TokenInfo {
  symbol: string;
  name: string;
  icon: string | null;
}

const URL = "https://lite-api.jup.ag/tokens/v2/search?query=";
const CHUNK = 100;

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
  const chunks = Array.from({ length: Math.ceil(mints.length / CHUNK) }, (_, index) =>
    mints.slice(index * CHUNK, (index + 1) * CHUNK),
  );
  const found = await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const response = await fetch(URL + chunk.join(","));
        return response.ok ? parseTokens(await response.json()) : new Map<string, TokenInfo>();
      } catch {
        return new Map<string, TokenInfo>();
      }
    }),
  );
  return new Map(found.flatMap((tokens) => [...tokens]));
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
