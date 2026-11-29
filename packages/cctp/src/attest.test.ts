import { getBase16Decoder } from "@solana/kit";
import { describe, expect, test, vi, afterEach } from "vite-plus/test";
import { fetchAttestation } from "./attest.ts";
import { eventAccount } from "./fixtures.ts";

const SIGNATURE = new Uint8Array(65).fill(0xab);

const hexOf = (bytes: Uint8Array) => `0x${getBase16Decoder().decode(bytes)}`;

const complete = (message: Uint8Array) => ({
  status: "complete",
  attestation: hexOf(SIGNATURE),
  message: hexOf(message),
});

const rpcWithHistory = (history: { signature: string; err: unknown }[]) => ({
  getSignaturesForAddress: () => ({ send: async () => history }),
});
const created = (...signatures: string[]) =>
  rpcWithHistory(signatures.map((signature) => ({ signature, err: null })));

const respond = (status: number, body: unknown) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );

const requestedUrl = () => vi.mocked(fetch).mock.calls[0]?.[0];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("v1", () => {
  test("looks up the keccak-256 of the message and returns the attestation once complete", async () => {
    respond(200, { status: "complete", attestation: hexOf(SIGNATURE) });
    expect(await fetchAttestation(created() as never, eventAccount("v1"))).toEqual({
      attestation: SIGNATURE,
      destinationMessage: null,
    });
    expect(requestedUrl()).toBe(
      "https://iris-api.circle.com/v1/attestations/0xb9656282c403631dfc4063a861744f9f6e641834038d72fc318bf00e98c1a47b",
    );
  });

  test("returns null while pending or not found", async () => {
    respond(200, { status: "pending_confirmations", attestation: "PENDING" });
    expect(await fetchAttestation(created() as never, eventAccount("v1"))).toBeNull();
    respond(404, {});
    expect(await fetchAttestation(created() as never, eventAccount("v1"))).toBeNull();
  });

  test("throws when Circle is rate limiting or down instead of reporting pending", async () => {
    respond(429, {});
    await expect(fetchAttestation(created() as never, eventAccount("v1"))).rejects.toThrow(/429/);
  });

  test.each([["0x"], ["0xabc"], ["0xzz"], [null], [hexOf(new Uint8Array(64))]])(
    "throws on an unreadable attestation %s",
    async (attestation) => {
      respond(200, { status: "complete", attestation });
      await expect(fetchAttestation(created() as never, eventAccount("v1"))).rejects.toThrow(
        /unreadable/,
      );
    },
  );
});

describe("v2", () => {
  const account = eventAccount("v2");
  const signed = (change?: number) => {
    const message = Uint8Array.from(account.message);
    message.fill(1, 12, 44);
    message.fill(2, 144, 148);
    message.fill(3, 312, 376);
    if (change !== undefined) message[change] = 0;
    return message;
  };

  test("picks the message matching the account, ignoring fields Circle fills in", async () => {
    respond(200, { messages: [complete(signed(247)), complete(signed())] });
    expect(await fetchAttestation(created("a") as never, account)).toEqual({
      attestation: SIGNATURE,
      destinationMessage: signed(),
    });
  });

  test.each([
    ["just before the nonce", signed(11)],
    ["just after the nonce", signed(44)],
    ["just before finalityThresholdExecuted", signed(143)],
    ["just after finalityThresholdExecuted", signed(148)],
    ["just before feeExecuted", signed(311)],
    ["in length", Uint8Array.of(...signed(), 0)],
  ])("does not match a message that differs %s", async (_label, message) => {
    respond(200, { messages: [complete(message)] });
    expect(await fetchAttestation(created("a") as never, account)).toBeNull();
  });

  test("looks up the oldest successful transaction of the account", async () => {
    respond(200, { messages: [] });
    await fetchAttestation(
      rpcWithHistory([
        { signature: "later", err: null },
        { signature: "creation", err: null },
        { signature: "failed", err: { InstructionError: [0, "Custom"] } },
      ]) as never,
      account,
    );
    expect(requestedUrl()).toBe(
      "https://iris-api.circle.com/v2/messages/5?transactionHash=creation",
    );
  });

  test("returns null without asking Circle when the account has no history", async () => {
    respond(200, { messages: [complete(signed())] });
    expect(await fetchAttestation(created() as never, account)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  test("fails instead of guessing when the history is longer than one page", async () => {
    respond(200, { messages: [complete(signed())] });
    const rpc = created(...Array.from({ length: 1000 }, String));
    await expect(fetchAttestation(rpc as never, account)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  test.each([
    ["pending", 200, { messages: [{ ...complete(signed()), status: "pending_confirmations" }] }],
    ["empty", 200, { messages: [] }],
    ["not found", 404, {}],
  ])("returns null when Circle's answer is %s", async (_label, status, body) => {
    respond(status, body);
    expect(await fetchAttestation(created("a") as never, account)).toBeNull();
  });

  test("throws when the matching message has an unreadable attestation", async () => {
    respond(200, { messages: [{ ...complete(signed()), attestation: "0x01" }] });
    await expect(fetchAttestation(created("a") as never, account)).rejects.toThrow(/unreadable/);
  });
});
