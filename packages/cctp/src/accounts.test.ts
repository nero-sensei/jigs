import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { getBase58Decoder, getBase64Decoder, lamports } from "@solana/kit";
import { describe, expect, test } from "vite-plus/test";
import { decodeEventAccount, findEventAccounts, isUnlocked } from "./accounts.ts";
import { PROGRAMS } from "./constants.ts";
import { addressOf, eventAccount, payer, rawAccount } from "./fixtures.ts";

const FIVE_DAYS = 5 * 24 * 60 * 60;

describe("decodeEventAccount", () => {
  test("reads the rent payer and message of a v1 account", () => {
    const account = eventAccount("v1");
    expect(account.rentPayer).toBe(payer);
    expect(account.message).toHaveLength(248);
    expect(account.unlocksAt).toBeNull();
  });

  test("derives the v2 unlock time from created_at", () => {
    const account = eventAccount("v2", 1, 1_700_000_000n);
    expect(account.rentPayer).toBe(payer);
    expect(account.message).toHaveLength(376);
    expect(account.unlocksAt).toBe(1_700_000_000 + FIVE_DAYS);
  });

  test("rejects a message cut short", () => {
    const data = rawAccount("v1", new Uint8Array(248)).subarray(0, 100);
    expect(() => decodeEventAccount("v1", addressOf(1), lamports(0n), data)).toThrow(/truncated/);
  });

  test("rejects data too short to hold the length prefix", () => {
    expect(() => decodeEventAccount("v1", addressOf(1), lamports(0n), new Uint8Array(43))).toThrow(
      /too short/,
    );
    expect(() => decodeEventAccount("v2", addressOf(1), lamports(0n), new Uint8Array(51))).toThrow(
      /too short/,
    );
  });
});

test("v1 is always unlocked, v2 only two minutes past its unlock time", () => {
  const v2 = eventAccount("v2", 1, 1_000_000n);
  expect(isUnlocked(eventAccount("v1"), 0)).toBe(true);
  expect(isUnlocked(v2, v2.unlocksAt!)).toBe(false);
  expect(isUnlocked(v2, v2.unlocksAt! + 119)).toBe(false);
  expect(isUnlocked(v2, v2.unlocksAt! + 120)).toBe(true);
});

test("findEventAccounts asks both programs for this wallet's MessageSent accounts only", async () => {
  const calls: { program: string; filters: unknown }[] = [];
  const rpc = {
    getProgramAccounts: (program: string, config: { filters: unknown }) => ({
      send: async () => {
        calls.push({ program, filters: config.filters });
        const version = program === PROGRAMS.v1.program ? "v1" : "v2";
        const data = rawAccount(version, new Uint8Array(4).fill(9), 5n);
        return [
          {
            pubkey: addressOf(version === "v1" ? 1 : 2),
            account: { lamports: 10n, data: [getBase64Decoder().decode(data), "base64"] },
          },
        ];
      },
    }),
  };

  const accounts = await findEventAccounts(rpc as never, payer);

  const messageSent = getBase58Decoder().decode(
    sha256(utf8ToBytes("account:MessageSent")).subarray(0, 8),
  );
  expect(calls.map((call) => call.program).toSorted()).toEqual(
    [
      "CCTPmbSD7gX1bxKPAmg77w8oFzNFpaQiQUWD43TKaecd",
      "CCTPV2Sm4AdWt5296sk4P66VBZ7bEhcARwFaaS9YPbeC",
    ].toSorted(),
  );
  for (const { filters } of calls) {
    expect(filters).toContainEqual({
      memcmp: { offset: 0n, bytes: messageSent, encoding: "base58" },
    });
    expect(filters).toContainEqual({ memcmp: { offset: 8n, bytes: payer, encoding: "base58" } });
  }
  expect(
    accounts.map((account) => [account.version, account.message.length, account.lamports]),
  ).toEqual([
    ["v1", 4, 10n],
    ["v2", 4, 10n],
  ]);
});
