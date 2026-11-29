import {
  useConnect,
  useConnectedWallet,
  useDisconnect,
  useIsWalletReady,
  useWallets,
} from "@solana/kit-plugin-wallet/react";
import { useEffect, useRef, useState } from "react";
import { walletClient } from "../wallet.ts";
import "./wallet-button.css";

const short = (value: string) => `${value.slice(0, 4)}…${value.slice(-4)}`;

export default function WalletButton() {
  const ready = useIsWalletReady(walletClient);
  const wallets = useWallets(walletClient);
  const connected = useConnectedWallet(walletClient);
  const connect = useConnect(walletClient);
  const disconnect = useDisconnect(walletClient);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (connected) setOpen(false);
  }, [connected]);

  function copy(value: string) {
    navigator.clipboard?.writeText(value).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      },
      () => {},
    );
  }

  return (
    <div className="wallet-button" ref={root}>
      {connected ? (
        <button
          ref={trigger}
          className="account"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <img src={connected.wallet.icon} alt="" width={20} height={20} />
          <span className="mono">{short(connected.account.address)}</span>
          <span className="caret" aria-hidden="true">
            ▾
          </span>
        </button>
      ) : (
        <button
          ref={trigger}
          className="connect"
          aria-expanded={open}
          disabled={!ready}
          onClick={() => setOpen((value) => !value)}
        >
          {connect.isRunning ? "Connecting…" : "Connect wallet"}
        </button>
      )}

      {open && (
        <div className="wallet-menu">
          {connected ? (
            <>
              <p className="mono">{connected.wallet.name}</p>
              <button onClick={() => copy(connected.account.address)}>
                {copied ? "Copied" : "Copy address"}
              </button>
              <button
                onClick={() => {
                  setOpen(false);
                  disconnect.dispatch();
                }}
              >
                Disconnect
              </button>
            </>
          ) : wallets.length === 0 ? (
            <p>No Solana wallet in this browser. Install one, then come back.</p>
          ) : (
            wallets.map((wallet) => (
              <button key={wallet.name} onClick={() => connect.dispatch(wallet)}>
                <img src={wallet.icon} alt="" width={20} height={20} />
                {wallet.name}
              </button>
            ))
          )}
          {!connected && connect.error !== undefined && (
            <p className="error mono" role="alert">
              Could not connect. Approve the request in your wallet.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
