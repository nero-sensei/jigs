import { findReclaims } from "@jigs/rent";
import { type Lamports, address, isAddress, lamports } from "@solana/kit";
import { useConnectedWallet } from "@solana/kit-plugin-wallet/react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { accounts, sol, usd } from "../format.ts";
import { useSolPrice } from "../price.ts";
import { rpc } from "../rpc.ts";
import { walletClient } from "../wallet.ts";
import "./rack.css";

type Check =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "done"; total: Lamports; count: number }
  | { status: "error"; message: string };

async function checkRent(wallet: string) {
  const { reclaims } = await findReclaims(rpc, address(wallet));
  const total = lamports(reclaims.reduce((sum, reclaim) => sum + reclaim.lamports, 0n));
  return { total, count: reclaims.length };
}

export default function Rack() {
  const [input, setInput] = useState("");
  const [check, setCheck] = useState<Check>({ status: "idle" });
  const price = useSolPrice();
  const latest = useRef(0);
  const connected = useConnectedWallet(walletClient)?.account.address;

  useEffect(() => {
    if (!connected) return;
    setInput(connected);
    void run(connected);
  }, [connected]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await run(input.trim());
  }

  async function run(wallet: string) {
    const id = ++latest.current;
    if (!isAddress(wallet)) {
      setCheck({
        status: "error",
        message: "That is not a Solana address. Paste the full address and check again.",
      });
      return;
    }
    setCheck({ status: "checking" });
    try {
      const result = await checkRent(wallet);
      if (latest.current === id) setCheck({ status: "done", ...result });
    } catch {
      if (latest.current === id) {
        setCheck({
          status: "error",
          message: "Could not check this wallet. Try again in a moment.",
        });
      }
    }
  }

  function onChange(value: string) {
    setInput(value);
    if (check.status !== "checking") setCheck({ status: "idle" });
  }

  const error = check.status === "error";
  const wallet = input.trim();

  return (
    <>
      <form className="check" onSubmit={onSubmit}>
        <input
          value={input}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Paste a Solana address to check it"
          aria-label="Wallet address"
          aria-invalid={error}
          aria-describedby={error ? "check-error" : undefined}
          spellCheck={false}
          autoComplete="off"
          readOnly={check.status === "checking"}
        />
        <button className="ghost" type="submit" disabled={check.status === "checking"}>
          {check.status === "checking" ? "Checking" : "Check"}
        </button>
      </form>
      {error && (
        <p id="check-error" className="check-error mono" role="alert">
          {check.message}
        </p>
      )}

      <section className="rack">
        <a
          className="plate"
          href={check.status === "done" ? `/rent/?wallet=${wallet}` : "/rent/"}
          aria-labelledby="rent-title"
        >
          <div className="no mono">
            <span>J-01</span>
            <span className="live">● live</span>
          </div>
          <h2 className="wide" id="rent-title">
            Rent
          </h2>
          <p>Close empty token accounts and pull the extra rent out of the ones you keep.</p>
          <div aria-live="polite">
            {check.status === "checking" && <div className="found pending mono">checking…</div>}
            {check.status === "done" &&
              (check.count > 0 ? (
                <div className="found">
                  <div>
                    <b className="mono">{sol(check.total)} SOL</b>
                    {price !== null && <small className="mono">≈ {usd(check.total, price)}</small>}
                  </div>
                  <span className="mono">{accounts(check.count)} →</span>
                </div>
              ) : (
                <div className="found none mono">nothing to reclaim</div>
              ))}
          </div>
          <dl className="spec mono">
            <div>
              <dt>chain</dt>
              <dd>solana</dd>
            </div>
          </dl>
        </a>
        <div className="plate soon">
          <div className="no mono">
            <span>J-02</span>
            <span>in the shop</span>
          </div>
          <h2 className="wide">CCTP</h2>
          <p>Get back the SOL that Circle's USDC bridge locks on Solana every time you send.</p>
          <dl className="spec mono">
            <div>
              <dt>chain</dt>
              <dd>solana</dd>
            </div>
          </dl>
        </div>
      </section>
    </>
  );
}
