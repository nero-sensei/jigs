import { createSolanaRpc } from "@solana/kit";

export const rpc = createSolanaRpc(import.meta.env.PUBLIC_RPC_URL || "https://rpc.jigs.fyi");
