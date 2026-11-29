import { describe, expect, test } from "vite-plus/test";
import {
  screen,
  subscriptions,
  track,
  withinBudget,
  type Subscriptions,
  type Verdict,
} from "./subscriptions.ts";

const frame = (method: string, id: unknown = 1, params: unknown[] = []) =>
  JSON.stringify({ jsonrpc: "2.0", id, method, params });

const error = (verdict: Verdict) => ("reply" in verdict ? JSON.parse(verdict.reply) : null);
const forwarded = (verdict: Verdict) => ("forward" in verdict ? verdict.forward : null);

function subscribe(state: Subscriptions, id: number, result: unknown = id + 100) {
  expect(forwarded(screen(state, frame("slotSubscribe", id)))).not.toBeNull();
  track(state, JSON.stringify({ jsonrpc: "2.0", id, result }));
}

describe("allowed", () => {
  test.each(["signatureSubscribe", "slotSubscribe"])("forwards %s", (method) => {
    expect(forwarded(screen(subscriptions(), frame(method, 1, ["x"])))).toBe(
      frame(method, 1, ["x"]),
    );
  });

  test("forwards kit's id-less ping", () => {
    const ping = JSON.stringify({ jsonrpc: "2.0", method: "ping" });
    expect(forwarded(screen(subscriptions(), ping))).toBe(ping);
  });

  test("forwards an unsubscribe for a subscription upstream confirmed", () => {
    const state = subscriptions();
    subscribe(state, 1, 42);
    expect(forwarded(screen(state, frame("slotUnsubscribe", 2, [42])))).toBe(
      frame("slotUnsubscribe", 2, [42]),
    );
    expect(state.active.size).toBe(0);
  });

  test("forwards a rebuilt frame, never the client's bytes", () => {
    const state = subscriptions();
    subscribe(state, 1);
    const unsubscribe =
      '{"jsonrpc":"2.0","id":2,"method":"slotUnsubscribe","params":[101.0],"extra":"x"}';
    expect(forwarded(screen(state, unsubscribe))).toBe(frame("slotUnsubscribe", 2, [101]));
    const ping = '{"jsonrpc":"2.0","method":"ping","params":["x"],"smuggled":1}';
    expect(forwarded(screen(state, ping))).toBe('{"jsonrpc":"2.0","method":"ping"}');
  });

  test("duplicate keys forward only the value that was checked", () => {
    const state = subscriptions();
    subscribe(state, 1);
    const smuggled =
      '{"jsonrpc":"2.0","id":2,"method":"logsSubscribe","method":"slotSubscribe","params":["all"]}';
    expect(forwarded(screen(state, smuggled))).toBe(frame("slotSubscribe", 2, ["all"]));
    const unsubscribe =
      '{"jsonrpc":"2.0","id":3,"method":"slotUnsubscribe","params":[999],"params":[101]}';
    expect(forwarded(screen(state, unsubscribe))).toBe(frame("slotUnsubscribe", 3, [101]));
  });
});

describe("rejected", () => {
  test.each([
    "logsSubscribe",
    "programSubscribe",
    "blockSubscribe",
    "rootSubscribe",
    "voteSubscribe",
    "slotsUpdatesSubscribe",
    "getBalance",
    "sendTransaction",
  ])("%s with the id echoed", (method) => {
    expect(error(screen(subscriptions(), frame(method, "abc", ["all"])))).toEqual({
      jsonrpc: "2.0",
      id: "abc",
      error: { code: -32601, message: "method not allowed" },
    });
  });

  test.each([
    ["non-JSON", "{nope", -32700],
    ["a batch", `[${frame("slotSubscribe")}]`, -32600],
    ["an empty batch", "[]", -32600],
    ["a bare value", "42", -32600],
    ["null", "null", -32600],
    ["a call without a method", JSON.stringify({ jsonrpc: "2.0", id: 1 }), -32600],
    ["a binary frame", new ArrayBuffer(8), -32600],
  ])("%s", (_label, data, code) => {
    expect(error(screen(subscriptions(), data)).error.code).toBe(code);
  });

  test("a frame over 4 KB", () => {
    const fits = frame("slotSubscribe", 1, ["x".repeat(4000)]);
    expect(forwarded(screen(subscriptions(), fits))).not.toBeNull();
    expect(error(screen(subscriptions(), `${fits}${" ".repeat(200)}`)).error.message).toBe(
      "frame too large",
    );
  });

  test.each([
    ["a ping with an id", frame("ping", "x")],
    [
      "an unsubscribe without an id",
      JSON.stringify({ jsonrpc: "2.0", method: "slotUnsubscribe", params: [1] }),
    ],
    ["accountSubscribe", frame("accountSubscribe", 1, ["x"])],
  ])("%s", (_label, data) => {
    expect(error(screen(subscriptions(), data))).not.toBeNull();
  });

  test("a subscribe without an id, which upstream would never confirm", () => {
    const state = subscriptions();
    const verdict = screen(state, JSON.stringify({ jsonrpc: "2.0", method: "slotSubscribe" }));
    expect(error(verdict).id).toBeNull();
    expect(state.pending.size).toBe(0);
  });

  test("an object id is not echoed", () => {
    expect(error(screen(subscriptions(), frame("logsSubscribe", { x: 1 }))).id).toBeNull();
  });
});

describe("subscription cap", () => {
  test("allows 4 active or pending subscriptions, then refuses", () => {
    const state = subscriptions();
    for (let id = 1; id <= 2; id++) subscribe(state, id);
    for (let id = 3; id <= 4; id++) {
      expect(forwarded(screen(state, frame("slotSubscribe", id)))).not.toBeNull();
    }
    const reply = error(screen(state, frame("signatureSubscribe", 5, ["x"])));
    expect(reply).toMatchObject({ id: 5, error: { code: -32005 } });
  });

  test("unsubscribing frees a slot", () => {
    const state = subscriptions();
    for (let id = 1; id <= 4; id++) subscribe(state, id);
    expect(error(screen(state, frame("slotSubscribe", 17)))).not.toBeNull();
    expect(forwarded(screen(state, frame("slotUnsubscribe", 18, [101])))).not.toBeNull();
    expect(error(screen(state, frame("slotSubscribe", 19)))).not.toBeNull();
    track(state, JSON.stringify({ jsonrpc: "2.0", id: 18, result: true }));
    expect(forwarded(screen(state, frame("slotSubscribe", 20)))).not.toBeNull();
  });

  test("a failed subscribe frees its slot", () => {
    const state = subscriptions();
    expect(forwarded(screen(state, frame("slotSubscribe", 1)))).not.toBeNull();
    track(
      state,
      JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "bad" } }),
    );
    expect([state.pending.size, state.active.size]).toEqual([0, 0]);
  });

  test("notifications and unrelated replies do not touch the count", () => {
    const state = subscriptions();
    subscribe(state, 1);
    expect(forwarded(screen(state, frame("slotSubscribe", 2)))).not.toBeNull();
    for (const message of [
      JSON.stringify({ jsonrpc: "2.0", method: "slotNotification", params: { subscription: 101 } }),
      JSON.stringify({ jsonrpc: "2.0", id: 99, result: 5 }),
      "not json",
      new ArrayBuffer(4),
    ]) {
      track(state, message);
    }
    expect([state.pending.size, state.active.size]).toEqual([1, 1]);
  });

  test.each([
    ["an unknown subscription id", frame("slotUnsubscribe", 9, [999])],
    ["the subscription id as a string", frame("slotUnsubscribe", 9, ["101"])],
    ["the wrong unsubscribe method", frame("signatureUnsubscribe", 9, [101])],
    ["missing params", JSON.stringify({ jsonrpc: "2.0", id: 9, method: "slotUnsubscribe" })],
    ["a trailing param", frame("slotUnsubscribe", 9, [101, "x"])],
    ["a fractional id", '{"jsonrpc":"2.0","id":9,"method":"slotUnsubscribe","params":[101.5]}'],
    [
      "params as an object",
      '{"jsonrpc":"2.0","id":9,"method":"slotUnsubscribe","params":{"0":101}}',
    ],
  ])("bogus unsubscribes cannot free slots: %s", (_label, data) => {
    const state = subscriptions();
    for (let id = 1; id <= 4; id++) subscribe(state, id);
    expect(error(screen(state, data))).toMatchObject({ id: 9, error: { code: -32602 } });
    expect(error(screen(state, frame("slotSubscribe", 17)))).not.toBeNull();
  });

  test("the same subscription cannot be unsubscribed twice", () => {
    const state = subscriptions();
    subscribe(state, 1);
    expect(forwarded(screen(state, frame("slotUnsubscribe", 2, [101])))).not.toBeNull();
    expect(error(screen(state, frame("slotUnsubscribe", 3, [101])))).not.toBeNull();
  });

  test("reusing a pending id cannot hide a subscription", () => {
    const state = subscriptions();
    expect(forwarded(screen(state, frame("slotSubscribe", 1)))).not.toBeNull();
    for (const method of ["slotSubscribe", "slotUnsubscribe", "ping"]) {
      expect(error(screen(state, frame(method, 1, [101])))).toMatchObject({
        id: 1,
        error: { code: -32600 },
      });
    }
    expect(state.pending.size).toBe(1);
  });

  test("an unsubscribe reply cannot be counted as a subscription", () => {
    const state = subscriptions();
    subscribe(state, 1);
    expect(forwarded(screen(state, frame("slotUnsubscribe", "x", [101])))).not.toBeNull();
    expect(error(screen(state, frame("slotSubscribe", "x")))).toMatchObject({
      error: { code: -32600 },
    });
    track(state, JSON.stringify({ jsonrpc: "2.0", id: "x", result: true }));
    expect([state.pending.size, state.active.size]).toEqual([0, 0]);
  });
});

describe("frame budget", () => {
  test("allows a burst of 60 frames, then one per second", () => {
    const state = subscriptions(0);
    for (let i = 0; i < 60; i++) expect(withinBudget(state, 0)).toBe(true);
    expect(withinBudget(state, 0)).toBe(false);
    expect(withinBudget(state, 5_000)).toBe(true);
  });
});
