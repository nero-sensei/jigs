import { planMessages } from "@jigs/solana";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import {
  AccountRole,
  type ReadonlyUint8Array,
  createNoopSigner,
  getBase16Decoder,
  getProgramDerivedAddress,
  getTransactionMessageSize,
  getTransactionMessageSizeLimit,
} from "@solana/kit";
import { describe, expect, test } from "vite-plus/test";
import { MAX_RECLAIMS_PER_TRANSACTION, PROGRAMS } from "./constants.ts";
import { addressOf, attestationFor, eventAccount, payer } from "./fixtures.ts";
import { getReclaimInstruction } from "./instruction.ts";

const signer = createNoopSigner(payer);
const hex = (bytes: ReadonlyUint8Array) => getBase16Decoder().decode(bytes);
const RECLAIM = hex(sha256(utf8ToBytes("global:reclaim_event_account")).subarray(0, 8));

describe("getReclaimInstruction", () => {
  test("encodes v1 data as discriminator, u32 length, attestation", () => {
    const { data } = getReclaimInstruction(
      eventAccount("v1"),
      { attestation: Uint8Array.of(0xaa, 0xbb, 0xcc), destinationMessage: null },
      signer,
    );
    expect(hex(data)).toBe(`${RECLAIM}03000000aabbcc`);
  });

  test("appends the length-prefixed destination message for v2", () => {
    const { data } = getReclaimInstruction(
      eventAccount("v2"),
      {
        attestation: Uint8Array.of(0xaa, 0xbb, 0xcc),
        destinationMessage: Uint8Array.of(0xdd, 0xee),
      },
      signer,
    );
    expect(hex(data)).toBe(`${RECLAIM}03000000aabbcc02000000ddee`);
  });

  test("ignores a stray destination message on v1", () => {
    const { data } = getReclaimInstruction(
      eventAccount("v1"),
      { attestation: Uint8Array.of(0xaa), destinationMessage: Uint8Array.of(0xdd) },
      signer,
    );
    expect(hex(data)).toBe(`${RECLAIM}01000000aa`);
  });

  test.each(["v1", "v2"] as const)(
    "%s passes rent payer as signer, then the message transmitter PDA, then the event account",
    async (version) => {
      const account = eventAccount(version, 3);
      const { program } = PROGRAMS[version];
      const [state] = await getProgramDerivedAddress({
        programAddress: program,
        seeds: ["message_transmitter"],
      });
      const instruction = getReclaimInstruction(account, attestationFor(version), signer);
      expect(instruction.programAddress).toBe(program);
      expect(instruction.accounts).toEqual([
        { address: payer, role: AccountRole.WRITABLE_SIGNER, signer },
        { address: state, role: AccountRole.WRITABLE },
        { address: account.address, role: AccountRole.WRITABLE },
      ]);
    },
  );

  test("refuses a signer that did not pay the rent", () => {
    expect(() =>
      getReclaimInstruction(
        eventAccount("v1"),
        attestationFor("v1"),
        createNoopSigner(addressOf(9)),
      ),
    ).toThrow(/rent payer/);
  });

  test("refuses a v2 reclaim without a destination message", () => {
    expect(() =>
      getReclaimInstruction(
        eventAccount("v2"),
        { attestation: new Uint8Array(130), destinationMessage: null },
        signer,
      ),
    ).toThrow(/destination message/);
  });
});

describe("transaction packing", () => {
  const reclaims = [
    ...Array.from({ length: 12 }, (_, i) =>
      getReclaimInstruction(eventAccount("v1", i + 10), attestationFor("v1"), signer),
    ),
    ...Array.from({ length: 4 }, (_, i) =>
      getReclaimInstruction(eventAccount("v2", i + 40), attestationFor("v2"), signer),
    ),
  ];

  const plan = (version: 0 | 1) =>
    planMessages(signer, reclaims, version, MAX_RECLAIMS_PER_TRANSACTION);

  test.each([0, 1] as const)(
    "v%i keeps every reclaim and every transaction under its size limit",
    async (version) => {
      const messages = await plan(version);
      const kept = messages.flatMap((message) =>
        message.instructions.filter(
          (instruction) =>
            instruction.programAddress !== "ComputeBudget111111111111111111111111111111",
        ),
      );
      expect(kept).toHaveLength(reclaims.length);
      for (const message of messages) {
        expect(getTransactionMessageSize(message)).toBeLessThanOrEqual(
          getTransactionMessageSizeLimit(message),
        );
      }
    },
  );

  test("v1 needs fewer signatures than v0", async () => {
    expect((await plan(1)).length).toBeLessThan((await plan(0)).length);
  });
});
