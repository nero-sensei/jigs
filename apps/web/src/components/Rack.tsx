import { type Address, address, isAddress } from "@solana/kit";
import { useConnectedWallet } from "@solana/kit-plugin-wallet/react";
import { type FormEvent, useEffect, useState } from "react";
import { useSolPrice } from "../price.ts";
import { walletClient } from "../wallet.ts";
import { Plates, useChecks } from "./Plates.tsx";
import "./rack.css";

export default function Rack() {
  const [input, setInput] = useState("");
  const [checked, setChecked] = useState<{ wallet: Address; attempt: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const price = useSolPrice();
  const connected = useConnectedWallet(walletClient)?.account.address;
  const results = useChecks(checked?.wallet ?? null, null, checked?.attempt ?? 0);
  const checking = [...results.values()].includes("checking");

  useEffect(() => {
    if (!connected) return;
    setInput(connected);
    run(connected);
  }, [connected]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    run(input.trim());
  }

  function run(wallet: string) {
    if (!isAddress(wallet)) {
      setError("That is not a Solana address. Paste the full address and check again.");
      return;
    }
    setError(null);
    setChecked((last) => ({ wallet: address(wallet), attempt: (last?.attempt ?? 0) + 1 }));
  }

  function onChange(value: string) {
    setInput(value);
    setError(null);
    if (!checking) setChecked(null);
  }

  return (
    <>
      <form className="check" onSubmit={onSubmit}>
        <input
          value={input}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Paste a Solana address to check it"
          aria-label="Wallet address"
          aria-invalid={error !== null}
          aria-describedby={error ? "check-error" : undefined}
          spellCheck={false}
          autoComplete="off"
          readOnly={checking}
        />
        <button className="ghost" type="submit" disabled={checking}>
          {checking ? "Checking" : "Check"}
        </button>
      </form>
      {error && (
        <p id="check-error" className="check-error mono" role="alert">
          {error}
        </p>
      )}

      <Plates results={results} wallet={checked?.wallet ?? null} except={null} price={price} />
    </>
  );
}
