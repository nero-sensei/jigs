import { keccak_256 } from "@noble/hashes/sha3.js";
import {
  type GetSignaturesForAddressApi,
  type ReadonlyUint8Array,
  type Rpc,
  getBase16Decoder,
  getBase16Encoder,
} from "@solana/kit";
import type { EventAccount } from "./accounts.ts";

const IRIS_URL = "https://iris-api.circle.com";
const SOLANA_DOMAIN = 5;
const SIGNATURE_LIMIT = 1000;
const SIGNATURE_BYTES = 65;
const CIRCLE_FILLED = [
  [12, 44],
  [144, 148],
  [312, 376],
] as const;

export interface Attestation {
  attestation: ReadonlyUint8Array;
  destinationMessage: ReadonlyUint8Array | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function parseHex(value: unknown): ReadonlyUint8Array | null {
  const raw = typeof value === "string" && value.startsWith("0x") ? value.slice(2) : value;
  if (
    typeof raw !== "string" ||
    raw.length === 0 ||
    raw.length % 2 !== 0 ||
    !/^[0-9a-f]+$/i.test(raw)
  ) {
    return null;
  }
  return getBase16Encoder().encode(raw.toLowerCase());
}

function attestationBytes(value: unknown): ReadonlyUint8Array {
  const bytes = parseHex(value);
  if (!bytes || bytes.length % SIGNATURE_BYTES !== 0) {
    throw new Error("Circle returned an unreadable attestation");
  }
  return bytes;
}

const isSameMessage = (ours: ReadonlyUint8Array, circle: ReadonlyUint8Array) =>
  ours.length === circle.length &&
  ours.every(
    (byte, index) =>
      byte === circle[index] || CIRCLE_FILLED.some(([start, end]) => index >= start && index < end),
  );

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Circle answered ${response.status}, try again later`);
  return response.json();
}

export async function fetchAttestation(
  rpc: Rpc<GetSignaturesForAddressApi>,
  account: EventAccount,
): Promise<Attestation | null> {
  return account.version === "v1" ? fetchV1(account) : fetchV2(rpc, account);
}

async function fetchV1(account: EventAccount): Promise<Attestation | null> {
  const hash = getBase16Decoder().decode(keccak_256(account.message));
  const body = await getJson(`${IRIS_URL}/v1/attestations/0x${hash}`);
  if (!isRecord(body) || body.status !== "complete") return null;

  return { attestation: attestationBytes(body.attestation), destinationMessage: null };
}

async function fetchV2(
  rpc: Rpc<GetSignaturesForAddressApi>,
  account: EventAccount,
): Promise<Attestation | null> {
  const history = await rpc
    .getSignaturesForAddress(account.address, { limit: SIGNATURE_LIMIT })
    .send();
  if (history.length === SIGNATURE_LIMIT) throw new Error("too many signatures to find the bridge");
  const creation = history.findLast(({ err }) => err === null)?.signature;
  if (!creation) return null;

  const body = await getJson(
    `${IRIS_URL}/v2/messages/${SOLANA_DOMAIN}?transactionHash=${creation}`,
  );
  const messages: unknown[] = isRecord(body) && Array.isArray(body.messages) ? body.messages : [];
  for (const message of messages) {
    if (!isRecord(message)) continue;
    const bytes = parseHex(message.message);
    if (!bytes || !isSameMessage(account.message, bytes)) continue;
    if (message.status !== "complete") return null;
    return { attestation: attestationBytes(message.attestation), destinationMessage: bytes };
  }
  return null;
}
