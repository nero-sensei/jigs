import { type Instruction, decimalFixedPointToString, lamports, lamportsToSol } from "@solana/kit";
import { printPlan, scanArgs } from "@jigs/solana/cli";
import {
  MAX_RECLAIMS_PER_TRANSACTION,
  fetchAttestation,
  findEventAccounts,
  getReclaimInstruction,
  isUnlocked,
} from "../index.ts";

const { rpc, owner, simulate } = scanArgs();
const accounts = await findEventAccounts(rpc, owner.address);
const total = lamports(accounts.reduce((sum, account) => sum + account.lamports, 0n));

console.log(`${accounts.length} accounts, ${decimalFixedPointToString(lamportsToSol(total))} SOL`);

const instructions: Instruction[] = [];
for (const account of accounts) {
  if (!isUnlocked(account)) {
    console.log(
      `locked ${account.address} until ${new Date((account.unlocksAt ?? 0) * 1000).toISOString()}`,
    );
    continue;
  }
  const attestation = await fetchAttestation(rpc, account);
  if (attestation) instructions.push(getReclaimInstruction(account, attestation, owner));
  else console.log(`awaiting attestation ${account.address}`);
}

if (instructions.length === 0) process.exit(0);

await printPlan(rpc, owner, instructions, MAX_RECLAIMS_PER_TRANSACTION, simulate);
