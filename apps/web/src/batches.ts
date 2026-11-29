import type { Reclaim } from "@jigs/rent";
import { type Lamports, type TransactionMessage, lamports } from "@solana/kit";

export interface Batch<TMessage> {
  message: TMessage;
  lamports: Lamports;
}

export function toBatches<TMessage extends Pick<TransactionMessage, "instructions">>(
  messages: TMessage[],
  reclaims: Reclaim[],
): Batch<TMessage>[] {
  const byAccount = new Map(reclaims.map((reclaim) => [reclaim.address, reclaim.lamports]));
  return messages.map((message) => {
    const amounts = message.instructions.flatMap((instruction) => {
      const account = instruction.accounts?.[0]?.address;
      const amount = account === undefined ? undefined : byAccount.get(account);
      return amount === undefined ? [] : [amount];
    });
    return { message, lamports: lamports(amounts.reduce((sum, amount) => sum + amount, 0n)) };
  });
}
