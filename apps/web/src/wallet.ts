import { type Address, address, createClient, isAddress } from "@solana/kit";
import { walletSigner } from "@solana/kit-plugin-wallet";

export const RPC_URL = import.meta.env.PUBLIC_RPC_URL || "https://rpc.jigs.fyi";

export function initialWallet(): Address | null {
  const value = new URLSearchParams(location.search).get("wallet");
  return value && isAddress(value) ? address(value) : null;
}

export const walletClient = createClient().use(walletSigner({ chain: "solana:mainnet" }));
