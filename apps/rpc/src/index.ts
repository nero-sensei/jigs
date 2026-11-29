import { isAllowed } from "./methods.ts";
import { forward, parseUpstreams, rotation } from "./upstreams.ts";
import { proxyWebSocket } from "./websocket.ts";

export interface Env {
  RPC_URLS: string;
  ALLOWED_ORIGINS: string;
  UPSTREAM_ORIGIN: string;
  LIMITER: RateLimit;
  GPA_LIMITER: RateLimit;
  GLOBAL_LIMITER: RateLimit;
}

const MAX_BODY_BYTES = 16 * 1024;

const rpcError = (
  status: number,
  code: number,
  message: string,
  headers: Record<string, string> = {},
) => Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers });

function cors(origin: string): Record<string, string> {
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type, solana-client",
    "access-control-max-age": "7200",
    vary: "origin",
  };
}

const groups = (part = "") => part.split(":").filter(Boolean);

function rateLimitKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return mapped;
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("::");
  const left = groups(head);
  const right = groups(tail);
  const zeros = Array.from({ length: 8 - left.length - right.length }, () => "0");
  const [a = "0", b = "0", c = "0", d = "0"] = [...left, ...zeros, ...right];
  return [a, b, c, d.padStart(4, "0").slice(0, 2)].join(":");
}

const limited = async (limiter: RateLimit, key: string) => !(await limiter.limit({ key })).success;

export default {
  async fetch(request, env): Promise<Response> {
    const origin = request.headers.get("origin") ?? "";
    const allowed = env.ALLOWED_ORIGINS.split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (!allowed.includes(origin)) return rpcError(403, -32003, "origin not allowed");

    const headers = cors(origin);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });

    const caller = rateLimitKey(request.headers.get("cf-connecting-ip") ?? "unknown");
    if (await limited(env.LIMITER, caller)) return rpcError(429, -32005, "rate limited", headers);

    const upstreams = rotation(parseUpstreams(env.RPC_URLS));
    const [upstream] = upstreams;
    if (!upstream || !env.UPSTREAM_ORIGIN) {
      return rpcError(503, -32603, "no upstream configured", headers);
    }

    if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      if (await limited(env.GLOBAL_LIMITER, "global")) {
        return rpcError(429, -32005, "rate limited", headers);
      }
      for (const url of upstreams) {
        const response = await proxyWebSocket(url, env.UPSTREAM_ORIGIN).catch(() => null);
        if (response) return response;
      }
      return rpcError(502, -32603, "upstream refused websocket", headers);
    }

    if (request.method !== "POST") return rpcError(405, -32600, "use POST", headers);
    const length = Number(request.headers.get("content-length") ?? Number.NaN);
    if (!Number.isFinite(length)) return rpcError(411, -32600, "content-length required", headers);
    if (length > MAX_BODY_BYTES) return rpcError(413, -32600, "request too large", headers);

    const body = await request.arrayBuffer();
    if (body.byteLength > MAX_BODY_BYTES) {
      return rpcError(413, -32600, "request too large", headers);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return rpcError(400, -32700, "parse error", headers);
    }
    if (!isAllowed(parsed)) return rpcError(400, -32601, "method not allowed", headers);
    if (
      (parsed.method === "getProgramAccounts" && (await limited(env.GPA_LIMITER, caller))) ||
      (await limited(env.GLOBAL_LIMITER, "global"))
    ) {
      return rpcError(429, -32005, "rate limited", headers);
    }

    const response = await forward(upstreams, parsed, env.UPSTREAM_ORIGIN);
    if (!response) return rpcError(502, -32603, "all upstreams failed", headers);
    if (!response.ok) {
      await response.body?.cancel();
      return rpcError(response.status, -32603, "upstream rejected request", headers);
    }

    return new Response(response.body, {
      status: response.status,
      headers: { ...headers, "content-type": "application/json" },
    });
  },
} satisfies ExportedHandler<Env>;
