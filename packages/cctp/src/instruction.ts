import {
  AccountRole,
  type TransactionSigner,
  addEncoderSizePrefix,
  fixEncoderSize,
  getBytesEncoder,
  getStructEncoder,
  getU32Encoder,
} from "@solana/kit";
import type { EventAccount } from "./accounts.ts";
import type { Attestation } from "./attest.ts";
import { PROGRAMS } from "./constants.ts";

const RECLAIM_DISCRIMINATOR = new Uint8Array([94, 198, 180, 159, 131, 236, 15, 174]);

const discriminator = fixEncoderSize(getBytesEncoder(), RECLAIM_DISCRIMINATOR.length);
const sizePrefixed = addEncoderSizePrefix(getBytesEncoder(), getU32Encoder());
const v1Data = getStructEncoder([
  ["discriminator", discriminator],
  ["attestation", sizePrefixed],
]);
const v2Data = getStructEncoder([
  ["discriminator", discriminator],
  ["attestation", sizePrefixed],
  ["destinationMessage", sizePrefixed],
]);

export function getReclaimInstruction(
  account: EventAccount,
  { attestation, destinationMessage }: Attestation,
  rentPayer: TransactionSigner,
) {
  if (rentPayer.address !== account.rentPayer) {
    throw new Error(
      `${account.address}: rent payer is ${account.rentPayer}, not ${rentPayer.address}`,
    );
  }
  if (account.version === "v2" && !destinationMessage) {
    throw new Error(`${account.address}: v2 reclaim needs a destination message`);
  }

  const data =
    account.version === "v2" && destinationMessage
      ? v2Data.encode({ discriminator: RECLAIM_DISCRIMINATOR, attestation, destinationMessage })
      : v1Data.encode({ discriminator: RECLAIM_DISCRIMINATOR, attestation });

  const { program, state } = PROGRAMS[account.version];
  return {
    programAddress: program,
    accounts: [
      { address: rentPayer.address, role: AccountRole.WRITABLE_SIGNER, signer: rentPayer },
      { address: state, role: AccountRole.WRITABLE },
      { address: account.address, role: AccountRole.WRITABLE },
    ],
    data,
  };
}
