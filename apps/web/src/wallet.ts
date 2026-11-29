import { type Address, address, createClient, isAddress } from "@solana/kit";
import { walletSigner } from "@solana/kit-plugin-wallet";
import { useConnectedWallet, useIsWalletReady } from "@solana/kit-plugin-wallet/react";
import { useState } from "preact/hooks";

export const walletClient = createClient().use(walletSigner({ chain: "solana:mainnet" }));

function initialWallet(): Address | null {
  const value = new URLSearchParams(location.search).get("wallet");
  return value && isAddress(value) ? address(value) : null;
}

export function useOwner() {
  const ready = useIsWalletReady(walletClient);
  const connected = useConnectedWallet(walletClient);
  const [viewing] = useState(initialWallet);
  const mine = connected ? address(connected.account.address) : null;
  return {
    ready,
    owner: ready ? (mine ?? viewing) : null,
    replaced: ready && mine && viewing && mine !== viewing ? viewing : null,
  };
}
