import {
  type Instruction,
  type Rpc,
  type SimulateTransactionApi,
  type TransactionSigner,
  address,
  createNoopSigner,
  createSolanaRpc,
  estimateResourceLimitsFactory,
} from "@solana/kit";
import { planMessages } from "./plan.ts";

export function scanArgs() {
  const rpcUrl = process.env.RPC_URL;
  const [wallet] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
  if (!rpcUrl || !wallet) {
    console.error("usage: RPC_URL=<url> node src/cli/scan.ts <wallet> [--simulate]");
    process.exit(1);
  }
  return {
    rpc: createSolanaRpc(rpcUrl),
    owner: createNoopSigner(address(wallet)),
    simulate: process.argv.includes("--simulate"),
  };
}

export async function printPlan(
  rpc: Rpc<SimulateTransactionApi>,
  payer: TransactionSigner,
  instructions: Instruction[],
  maxInstructionsPerTransaction: number,
  simulate: boolean,
): Promise<void> {
  const estimate = estimateResourceLimitsFactory({ rpc });

  for (const version of [1, 0] as const) {
    const messages = await planMessages(
      payer,
      instructions,
      version,
      maxInstructionsPerTransaction,
    );
    console.log(
      `v${version}: ${instructions.length} instructions in ${messages.length} transaction(s)`,
    );

    if (!simulate) continue;

    for (const [index, message] of messages.entries()) {
      const label = `  tx ${index + 1}/${messages.length}`;
      try {
        const { computeUnitLimit } = await estimate(message);
        console.log(`${label} ok, ${computeUnitLimit} CU`);
      } catch (error) {
        const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
        console.log(`${label} failed: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
    }
  }
}
