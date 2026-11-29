import { createClient } from "@solana/kit";
import { walletSigner } from "@solana/kit-plugin-wallet";

export const RPC_URL = import.meta.env.PUBLIC_RPC_URL || "https://rpc.jigs.fyi";

export const walletClient = createClient().use(walletSigner({ chain: "solana:mainnet" }));
