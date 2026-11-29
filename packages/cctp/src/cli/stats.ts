import { createSolanaRpc } from "@solana/kit";
import { countOpenAccounts } from "../count.ts";

const rpcUrl = process.env.RPC_URL;
if (!rpcUrl) {
  console.error("usage: RPC_URL=<url> node src/cli/stats.ts");
  process.exit(1);
}

const totals = await countOpenAccounts(createSolanaRpc(rpcUrl));

console.log(
  JSON.stringify(
    totals,
    (_key, value) => (typeof value === "bigint" ? value.toString() : value),
    2,
  ),
);
