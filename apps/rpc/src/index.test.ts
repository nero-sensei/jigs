import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import worker, { type Env } from "./index.ts";

const ORIGIN = "https://jigs.fyi";
const UPSTREAMS = ["https://a.example/?api-key=secret-a", "https://b.example/?api-key=secret-b"];
const CCTP_V1 = "CCTPmbSD7gX1bxKPAmg77w8oFzNFpaQiQUWD43TKaecd";
const CCTP_V2 = "CCTPV2Sm4AdWt5296sk4P66VBZ7bEhcARwFaaS9YPbeC";
const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const DISCRIMINATOR = "Nyg4DX4hvEf";

const consulted: [string, string][] = [];
const blocked = new Set<string>();
const limiter = (name: string): RateLimit => ({
  limit: async ({ key }) => {
    consulted.push([name, key]);
    return { success: !blocked.has(name) };
  },
});
const keysFor = (name: string) => consulted.filter(([used]) => used === name).map(([, key]) => key);

const env: Env = {
  RPC_URLS: UPSTREAMS.join(","),
  ALLOWED_ORIGINS: `${ORIGIN},http://localhost:4321`,
  UPSTREAM_ORIGIN: "https://upstream-origin.example",
  LIMITER: limiter("LIMITER"),
  GPA_LIMITER: limiter("GPA_LIMITER"),
  GLOBAL_LIMITER: limiter("GLOBAL_LIMITER"),
};

interface Init {
  method?: string;
  headers?: Record<string, string>;
}

const call = (body: unknown, { method = "POST", headers = {} }: Init = {}) => {
  const text = body === null ? null : typeof body === "string" ? body : JSON.stringify(body);
  const length =
    text === null ? {} : { "content-length": String(new TextEncoder().encode(text).length) };
  return worker.fetch(
    new Request("https://rpc.jigs.fyi/", {
      method,
      body: text,
      headers: { origin: ORIGIN, "content-type": "application/json", ...length, ...headers },
    }),
    env,
  );
};

const rpc = (method: string, params: unknown[] = []) => ({ jsonrpc: "2.0", id: 1, method, params });
const memcmp = (offset: number, bytes: string) => ({
  memcmp: { offset, bytes, encoding: "base58" },
});
const scan = (program: string, ...filters: unknown[]) =>
  rpc("getProgramAccounts", [program, { encoding: "base64", filters }]);
const walletScan = (program = CCTP_V1) =>
  scan(program, memcmp(0, DISCRIMINATOR), memcmp(8, WALLET));

const upstream = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const calledUrls = () => upstream.mock.calls.map(([url]) => url);
const sentBody = () => upstream.mock.calls[0]?.[1]?.body;
const hang = (_url: string, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
  });

beforeEach(() => {
  blocked.clear();
  consulted.length = 0;
  upstream.mockReset();
  upstream.mockResolvedValue(Response.json({ jsonrpc: "2.0", id: 1, result: 7 }));
  vi.stubGlobal("fetch", upstream);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("guards", () => {
  test.each([
    "https://evil.example",
    "",
    "null",
    "https://JIGS.fyi",
    "https://jigs.fyi/",
    "https://jigs.fyi:443",
    "http://jigs.fyi",
  ])("rejects origin %j before touching an upstream", async (origin) => {
    expect((await call(rpc("getBalance"), { headers: { origin } })).status).toBe(403);
    const upgrade = { method: "GET", headers: { origin, upgrade: "websocket" } };
    expect((await call(null, upgrade)).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  test("answers preflight with CORS for an allowed origin", async () => {
    const response = await call(null, { method: "OPTIONS" });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(response.headers.get("access-control-allow-headers")).toContain("solana-client");
  });

  test.each(["LIMITER", "GLOBAL_LIMITER"])("rate limits calls and upgrades on %s", async (name) => {
    blocked.add(name);
    expect((await call(rpc("getBalance"))).status).toBe(429);
    expect((await call(null, { method: "GET", headers: { upgrade: "websocket" } })).status).toBe(
      429,
    );
    expect(upstream).not.toHaveBeenCalled();
  });

  test.each([
    ["1.2.3.4", "1.2.3.4"],
    ["::ffff:1.2.3.4", "1.2.3.4"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:00"],
    ["2001:db8:1:ab12::1", "2001:db8:1:ab"],
    ["2001:db8:1:ffff::1", "2001:db8:1:ff"],
    ["2001:db8::1", "2001:db8:0:00"],
    ["2001:db8:1::", "2001:db8:1:00"],
    ["2001::5:6:7:8:9:a", "2001:0:5:00"],
    ["::1", "0:0:0:00"],
  ])("keys %s by %s", async (ip, key) => {
    await call(rpc("getBalance"), { headers: { "cf-connecting-ip": ip } });
    expect(keysFor("LIMITER")).toEqual([key]);
    expect(keysFor("GLOBAL_LIMITER")).toEqual(["global"]);
    expect(keysFor("GPA_LIMITER")).toEqual([]);
  });

  test("limits getProgramAccounts per caller on its own budget", async () => {
    await call(walletScan(), { headers: { "cf-connecting-ip": "2001:db8:1::7" } });
    expect(keysFor("GPA_LIMITER")).toEqual(["2001:db8:1:00"]);
    blocked.add("GPA_LIMITER");
    expect((await call(walletScan())).status).toBe(429);
    expect((await call(rpc("getBalance"))).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  test.each([
    "getBalance",
    "getEpochInfo",
    "getLatestBlockhash",
    "getMinimumBalanceForRentExemption",
    "getSignatureStatuses",
    "getSignaturesForAddress",
    "getTokenAccountsByOwner",
    "sendTransaction",
    "simulateTransaction",
  ])("allows %s", async (method) => {
    expect((await call(rpc(method))).status).toBe(200);
  });

  test("forwards a base64 account lookup for a single address", async () => {
    const request = rpc("getAccountInfo", [
      WALLET,
      { encoding: "base64", commitment: "confirmed" },
    ]);
    expect((await call(request)).status).toBe(200);
    expect(sentBody()).toBe(JSON.stringify(request));
  });

  const historyConfig = {
    encoding: "jsonParsed",
    commitment: "confirmed",
    maxSupportedTransactionVersion: 1,
  };
  const historySignature = "1".repeat(64);

  test("forwards one confirmed parsed history lookup", async () => {
    const request = rpc("getTransaction", [historySignature, historyConfig]);
    expect((await call(request)).status).toBe(200);
    expect(sentBody()).toBe(JSON.stringify(request));
  });

  test.each([
    [WALLET, historyConfig],
    [[historySignature], historyConfig],
    [historySignature, { ...historyConfig, encoding: "base64" }],
    [historySignature, { ...historyConfig, commitment: "processed" }],
    [historySignature, { ...historyConfig, maxSupportedTransactionVersion: 0 }],
    [historySignature, { ...historyConfig, arbitrary: true }],
  ])("refuses an invalid history lookup", async (...params) => {
    expect((await call(rpc("getTransaction", params))).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  test.each([
    [WALLET, { encoding: "jsonParsed" }],
    [[WALLET], { encoding: "base64" }],
    [WALLET, { encoding: "base64" }, WALLET],
  ])("refuses account lookups with invalid parameters", async (...params) => {
    expect((await call(rpc("getAccountInfo", params))).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  test.each([
    "getAccountInfo",
    "getMultipleAccounts",
    "getRecentPrioritizationFees",
    "getSlot",
    "isBlockhashValid",
    "getBlock",
    "requestAirdrop",
  ])("refuses %s", async (method) => {
    expect((await call(rpc(method))).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
    expect(keysFor("GLOBAL_LIMITER")).toEqual([]);
  });

  test.each([
    ["a batch", [rpc("getBalance")]],
    ["a call without a method", { jsonrpc: "2.0", id: 1 }],
    ["getProgramAccounts without params", rpc("getProgramAccounts")],
    ["getProgramAccounts without filters", rpc("getProgramAccounts", [CCTP_V1])],
    ["a scan of another program", scan(WALLET, memcmp(0, DISCRIMINATOR), memcmp(8, WALLET))],
    ["a scan with empty bytes", scan(CCTP_V1, memcmp(0, DISCRIMINATOR), memcmp(8, ""))],
    ["a discriminator-only scan", scan(CCTP_V1, memcmp(0, DISCRIMINATOR))],
    ["a one-byte prefix scan", scan(CCTP_V2, memcmp(0, DISCRIMINATOR), memcmp(8, "2"))],
    ["a wallet at the wrong offset", scan(CCTP_V1, memcmp(0, WALLET))],
    ["a wallet as a byte array", scan(CCTP_V1, { memcmp: { offset: 8, bytes: [1, 2, 3] } })],
    ["a wallet with a non-base58 character", scan(CCTP_V1, memcmp(8, `0${WALLET.slice(1)}`))],
  ])("refuses %s", async (_label, body) => {
    expect((await call(body)).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  test.each([CCTP_V1, CCTP_V2])("allows the site's wallet scan of %s", async (program) => {
    expect((await call(walletScan(program))).status).toBe(200);
    expect(sentBody()).toBe(JSON.stringify(walletScan(program)));
  });

  test("allows a scan for a 32-character address with a data slice", async () => {
    const body = rpc("getProgramAccounts", [
      CCTP_V2,
      {
        dataSlice: { offset: 8, length: 32 },
        filters: [memcmp(0, DISCRIMINATOR), memcmp(8, "1".repeat(32))],
      },
    ]);
    expect((await call(body)).status).toBe(200);
  });

  test("refuses malformed JSON", async () => {
    const response = await call("{not json");
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: -32700 } });
  });

  test("forwards only the method it checked when a key is duplicated", async () => {
    const smuggled =
      '{"jsonrpc":"2.0","id":1,"method":"getBlock","method":"getBalance","params":[]}';
    expect((await call(smuggled)).status).toBe(200);
    expect(sentBody()).toBe(JSON.stringify(rpc("getBalance")));
    upstream.mockClear();
    const hidden = '{"jsonrpc":"2.0","id":1,"method":"getBalance","method":"getBlock","params":[]}';
    expect((await call(hidden)).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

const raw = (headers: Record<string, string>, body: string, target = env) =>
  worker.fetch(
    new Request("https://rpc.jigs.fyi/", {
      method: "POST",
      body,
      headers: { origin: ORIGIN, ...headers },
    }),
    target,
  );

describe("body size", () => {
  const small = JSON.stringify(rpc("getBalance"));

  test.each([
    ["missing", {}],
    ["not a number", { "content-length": "abc" }],
  ])("asks for a length when content-length is %s", async (_label, headers) => {
    expect((await raw(headers, small)).status).toBe(411);
    expect(upstream).not.toHaveBeenCalled();
  });

  test("accepts a body at the 16 KiB cap", async () => {
    const body = JSON.stringify(rpc("getBalance", ["x".repeat(16 * 1024 - small.length - 2)]));
    expect(body.length).toBe(16 * 1024);
    expect((await call(body)).status).toBe(200);
  });

  test("refuses a declared length over the cap without reading it", async () => {
    expect((await raw({ "content-length": String(16 * 1024 + 1) }, small)).status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });

  test("refuses a body longer than its declared length", async () => {
    const body = JSON.stringify(rpc("getBalance", ["é".repeat(9000)]));
    expect(body.length).toBeLessThan(16 * 1024);
    expect((await raw({ "content-length": "10" }, body)).status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("forwarding", () => {
  test("relays the upstream answer with CORS headers", async () => {
    const response = await call(rpc("getBalance"));
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 1, result: 7 });
  });

  test("presents the configured origin upstream, never the caller's", async () => {
    await call(rpc("getBalance"), {
      headers: { origin: "http://localhost:4321", cookie: "session=1" },
    });
    const sent = new Headers(upstream.mock.calls[0]?.[1]?.headers);
    expect([...sent.keys()].toSorted()).toEqual(["content-type", "origin"]);
    expect(sent.get("origin")).toBe(env.UPSTREAM_ORIGIN);
    expect(upstream.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });

  test("rotates the starting upstream between requests", async () => {
    await call(rpc("getBalance"));
    await call(rpc("getBalance"));
    expect(new Set(calledUrls())).toEqual(new Set(UPSTREAMS));
  });

  test.each([
    ["a 429", () => Promise.resolve(new Response("", { status: 429 }))],
    ["a 503", () => Promise.resolve(new Response("", { status: 503 }))],
    ["a 401 from a bad key", () => Promise.resolve(new Response("", { status: 401 }))],
    [
      "a redirect",
      () => Promise.resolve(new Response("", { status: 302, headers: { location: "https://x" } })),
    ],
    ["a network error", () => Promise.reject(new TypeError("fetch failed"))],
  ])("fails over to the next upstream on %s", async (_label, failure) => {
    upstream.mockImplementationOnce(failure);
    const response = await call(rpc("getBalance"));
    expect(response.status).toBe(200);
    expect(new Set(calledUrls())).toEqual(new Set(UPSTREAMS));
  });

  test("answers a refused call with a generic error and drops the upstream body", async () => {
    let cancelled = false;
    const page = new ReadableStream({
      start: (controller) => controller.enqueue(new TextEncoder().encode("secret-a upstream page")),
      cancel: () => {
        cancelled = true;
      },
    });
    upstream.mockResolvedValueOnce(new Response(page, { status: 400 }));
    const response = await call(rpc("getBalance"));
    expect(response.status).toBe(400);
    expect(await response.text()).not.toMatch(/secret|example|upstream page/);
    expect(cancelled).toBe(true);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  test("never leaks upstream URLs when every upstream fails", async () => {
    upstream.mockResolvedValue(new Response("secret-a", { status: 500 }));
    const response = await call(rpc("getBalance"));
    expect(response.status).toBe(502);
    expect(await response.text()).not.toMatch(/secret|example/);
    expect(upstream).toHaveBeenCalledTimes(UPSTREAMS.length);
  });

  test("fails over a read that times out before headers", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    upstream.mockImplementationOnce(hang);
    const pending = call(rpc("getBalance"));
    await vi.advanceTimersByTimeAsync(15_000);
    expect((await pending).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  test("never resends a transaction after a timeout, since it may have been relayed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    upstream.mockImplementation(hang);
    const pending = call(rpc("sendTransaction"));
    await vi.advanceTimersByTimeAsync(15_000);
    expect((await pending).status).toBe(502);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  test("still fails over a transaction the upstream refused", async () => {
    upstream.mockResolvedValueOnce(new Response("", { status: 503 }));
    expect((await call(rpc("sendTransaction"))).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  test("stops the timeout once headers arrive, so slow bodies keep streaming", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await call(rpc("getBalance"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(upstream.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("refuses to proxy without an upstream origin", async () => {
    const body = JSON.stringify(rpc("getBalance"));
    const response = await raw({ "content-length": String(body.length) }, body, {
      ...env,
      UPSTREAM_ORIGIN: "",
    });
    expect(response.status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });
});

class FakeSocket extends EventTarget {
  sent: unknown[] = [];
  closed = false;
  accept() {}
  send(data: unknown) {
    if (this.closed) throw new TypeError("closed");
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  receive(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

const upgrade = () => call(null, { method: "GET", headers: { upgrade: "websocket" } });

function sockets() {
  const local = new FakeSocket();
  const remote = new FakeSocket();
  vi.stubGlobal(
    "WebSocketPair",
    class {
      0 = new FakeSocket();
      1 = local;
    },
  );
  vi.stubGlobal(
    "Response",
    class {
      status: number;
      constructor(_body: null, init: ResponseInit) {
        this.status = init.status ?? 200;
      }
    },
  );
  return { local, remote, accepted: { webSocket: remote } as unknown as Response };
}

describe("websocket", () => {
  test("opens upstream websockets with only the upgrade and configured origin", async () => {
    const { accepted } = sockets();
    upstream.mockResolvedValueOnce(accepted);
    const response = await call(null, {
      method: "GET",
      headers: {
        upgrade: "WebSocket",
        cookie: "session=1",
        "cf-connecting-ip": "1.2.3.4",
        "sec-websocket-key": "k",
        "sec-websocket-version": "13",
      },
    });
    const [url, init] = upstream.mock.calls[0] ?? [];
    const sent = new Headers(init?.headers);
    expect(response.status).toBe(101);
    expect(UPSTREAMS).toContain(url);
    expect([...sent.keys()].toSorted()).toEqual(["origin", "upgrade"]);
    expect(sent.get("origin")).toBe(env.UPSTREAM_ORIGIN);
  });

  test("never leaks a refused upstream", async () => {
    upstream.mockResolvedValue(new Response("secret-a upstream page", { status: 401 }));
    const response = await upgrade();
    expect(response.status).toBe(502);
    expect(await response.text()).not.toMatch(/secret|example/);
  });

  test("tries every upstream when an upgrade throws or is refused", async () => {
    upstream.mockRejectedValueOnce(new TypeError("fetch failed"));
    const response = await upgrade();
    expect(response.status).toBe(502);
    expect(new Set(calledUrls())).toEqual(new Set(UPSTREAMS));
  });

  test("fails over an upstream that does not finish the handshake in 5 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { accepted } = sockets();
    upstream.mockImplementationOnce(hang).mockResolvedValueOnce(accepted);
    const pending = upgrade();
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await pending).status).toBe(101);
    expect(new Set(calledUrls())).toEqual(new Set(UPSTREAMS));
  });

  test("relays allowed frames as rebuilt JSON and answers the rest locally", async () => {
    const { local, remote, accepted } = sockets();
    upstream.mockResolvedValueOnce(accepted);
    await upgrade();

    local.receive('{"jsonrpc":"2.0","id":1,"method":"logsSubscribe","method":"slotSubscribe"}');
    expect(remote.sent).toEqual(['{"jsonrpc":"2.0","id":1,"method":"slotSubscribe"}']);

    for (const frame of [
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "logsSubscribe", params: ["all"] }),
      JSON.stringify({ jsonrpc: "2.0", id: 3, method: "slotUnsubscribe", params: [5] }),
      new ArrayBuffer(4),
    ]) {
      local.receive(frame);
    }
    expect(remote.sent).toHaveLength(1);
    expect(local.sent.map((reply) => JSON.parse(String(reply)).error.code)).toEqual([
      -32601, -32602, -32600,
    ]);

    remote.receive(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 5 }));
    local.receive(
      JSON.stringify({ jsonrpc: "2.0", id: 4, method: "slotUnsubscribe", params: [5] }),
    );
    expect(remote.sent).toHaveLength(2);
    expect(local.sent).toHaveLength(4);
  });

  test("closes both sides instead of replying once the frame budget runs out", async () => {
    const { local, remote, accepted } = sockets();
    upstream.mockResolvedValueOnce(accepted);
    await upgrade();
    const ping = JSON.stringify({ jsonrpc: "2.0", method: "ping" });
    for (let i = 0; i < 61; i++) local.receive(ping);
    expect(remote.sent).toHaveLength(60);
    expect(local.sent).toHaveLength(0);
    expect([local.closed, remote.closed]).toEqual([true, true]);
  });

  test("closes both sides after two minutes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { local, remote, accepted } = sockets();
    upstream.mockResolvedValueOnce(accepted);
    await upgrade();
    vi.advanceTimersByTime(119_999);
    expect([local.closed, remote.closed]).toEqual([false, false]);
    vi.advanceTimersByTime(1);
    expect([local.closed, remote.closed]).toEqual([true, true]);
  });

  test("closing either side closes the other and stops the lifetime timer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { local, remote, accepted } = sockets();
    upstream.mockResolvedValueOnce(accepted);
    await upgrade();
    remote.dispatchEvent(new Event("close"));
    expect(local.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
