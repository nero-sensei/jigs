import {
  type Address,
  type Instruction,
  type Lamports,
  type TransactionMessage,
  type TransactionSigner,
  createClient,
  flattenTransactionPlan,
  lamports,
} from "@solana/kit";
import { rpcTransactionPlanner } from "@solana/kit-plugin-rpc";

export type Version = 0 | 1;

export interface Item {
  address: Address;
  lamports: Lamports;
  instruction: (signer: TransactionSigner) => Instruction;
}

export interface Batch<TMessage> {
  message: TMessage;
  lamports: Lamports;
}

export function toBatches<TMessage extends Pick<TransactionMessage, "instructions">>(
  messages: TMessage[],
  items: Pick<Item, "address" | "lamports">[],
): Batch<TMessage>[] {
  const byAccount = new Map(items.map((item) => [item.address, item.lamports]));
  return messages.map((message) => {
    const amounts = message.instructions.flatMap((instruction) => {
      const account = instruction.accounts?.find((meta) => byAccount.has(meta.address));
      const amount = account === undefined ? undefined : byAccount.get(account.address);
      return amount === undefined ? [] : [amount];
    });
    return { message, lamports: lamports(amounts.reduce((sum, amount) => sum + amount, 0n)) };
  });
}

export async function planBatches(
  items: Item[],
  signer: TransactionSigner,
  version: Version,
  maxInstructionsPerTransaction: number,
) {
  const client = createClient({ payer: signer }).use(
    rpcTransactionPlanner({ version, maxInstructionsPerTransaction }),
  );
  const plan = await client.planTransactions(items.map((item) => item.instruction(signer)));
  return toBatches(
    flattenTransactionPlan(plan).map((single) => single.message),
    items,
  );
}
