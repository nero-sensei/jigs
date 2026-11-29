import {
  type Instruction,
  type TransactionSigner,
  createClient,
  flattenTransactionPlan,
} from "@solana/kit";
import { rpcTransactionPlanner } from "@solana/kit-plugin-rpc";

export async function planMessages(
  payer: TransactionSigner,
  instructions: Instruction[],
  version: 0 | 1,
  maxInstructionsPerTransaction: number,
) {
  const client = createClient({ payer }).use(
    rpcTransactionPlanner({ version, maxInstructionsPerTransaction }),
  );
  return flattenTransactionPlan(await client.planTransactions(instructions)).map(
    (plan) => plan.message,
  );
}
