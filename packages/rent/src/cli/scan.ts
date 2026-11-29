import { decimalFixedPointToString, lamports, lamportsToSol } from "@solana/kit";
import { printPlan, scanArgs } from "@jigs/solana/cli";
import { MAX_RECLAIMS_PER_TRANSACTION, findReclaims, getReclaimInstruction } from "../index.ts";

const sol = (value: bigint) => decimalFixedPointToString(lamportsToSol(lamports(value)));
const { rpc, owner, simulate } = scanArgs();
const { reclaims, skipped } = await findReclaims(rpc, owner.address);

for (const action of ["close", "withdraw"] as const) {
  const matching = reclaims.filter((reclaim) => reclaim.action === action);
  const total = matching.reduce((sum, reclaim) => sum + reclaim.lamports, 0n);
  console.log(`${action}: ${matching.length} accounts, ${sol(total)} SOL`);
}
for (const { address: account, reason } of skipped) console.log(`skip ${account}: ${reason}`);

const instructions = reclaims.map((reclaim) => getReclaimInstruction(reclaim, owner));
if (instructions.length > 0) {
  await printPlan(rpc, owner, instructions, MAX_RECLAIMS_PER_TRANSACTION, simulate);
}
