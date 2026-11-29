import { createSolanaRpc } from "@solana/kit";

export const RPC_URL = import.meta.env.PUBLIC_RPC_URL || "https://rpc.jigs.fyi";

export const rpc = createSolanaRpc(RPC_URL);
