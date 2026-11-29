import { findEventAccounts, isUnlocked } from "@jigs/cctp";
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
  | { status: "done"; rent: Found | null; cctp: Found | null }
  | { status: "error"; message: string };

interface Found {
  total: Lamports;
  count: number;
}

const found = (items: { lamports: Lamports }[]): Found => ({
  total: lamports(items.reduce((sum, item) => sum + item.lamports, 0n)),
  count: items.length,
});

async function checkWallet(wallet: string) {
  const [rent, cctp] = await Promise.allSettled([
    findReclaims(rpc, address(wallet)),
    findEventAccounts(rpc, address(wallet)),
  ]);
  if (rent.status === "rejected" && cctp.status === "rejected") throw rent.reason;
  return {
    rent: rent.status === "fulfilled" ? found(rent.value.reclaims) : null,
    cctp:
      cctp.status === "fulfilled" ? found(cctp.value.filter((event) => isUnlocked(event))) : null,
  };
}

function FoundLine({
  check,
  pick,
  price,
}: {
  check: Check;
  pick: "rent" | "cctp";
  price: number | null;
}) {
  if (check.status === "checking") return <div className="found pending mono">checking…</div>;
  if (check.status !== "done") return null;
  const result = check[pick];
  if (result === null) return <div className="found none mono">could not check</div>;
  const { total, count } = result;
  return count > 0 ? (
    <div className="found">
      <div>
        <b className="mono">{sol(total)} SOL</b>
        {price !== null && <small className="mono">≈ {usd(total, price)}</small>}
      </div>
      <span className="mono">{accounts(count)} →</span>
    </div>
  ) : (
    <div className="found none mono">nothing to reclaim</div>
  );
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
      const result = await checkWallet(wallet);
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
            <FoundLine check={check} pick="rent" price={price} />
          </div>
          <dl className="spec mono">
            <div>
              <dt>chain</dt>
              <dd>solana</dd>
            </div>
          </dl>
        </a>
        <a
          className="plate"
          href={check.status === "done" ? `/cctp/?wallet=${wallet}` : "/cctp/"}
          aria-labelledby="cctp-title"
        >
          <div className="no mono">
            <span>J-02</span>
            <span className="live">● live</span>
          </div>
          <h2 className="wide" id="cctp-title">
            CCTP
          </h2>
          <p>Get back the SOL that Circle's USDC bridge locks on Solana every time you send.</p>
          <div aria-live="polite">
            <FoundLine check={check} pick="cctp" price={price} />
          </div>
          <dl className="spec mono">
            <div>
              <dt>chain</dt>
              <dd>solana</dd>
            </div>
          </dl>
        </a>
      </section>
    </>
  );
}
