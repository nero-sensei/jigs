import {
  MAX_RECLAIMS_PER_TRANSACTION,
  type Reclaim,
  type Skipped,
  findReclaims,
  getReclaimInstruction,
} from "@jigs/rent";
import { type Address, type Lamports, address, lamports } from "@solana/kit";
import { useConnectedWallet } from "@solana/kit-plugin-wallet/react";
import { useEffect, useMemo, useState } from "react";
import { useCountUp } from "../countUp.ts";
import { accounts, count, short, sol, solPrecise, usd } from "../format.ts";
import { useSolPrice } from "../price.ts";
import { rpc } from "../rpc.ts";
import type { Item } from "../signing/batches.ts";
import SignPanel from "../signing/SignPanel.tsx";
import { useSigning } from "../signing/useSigning.ts";
import { type TokenInfo, useTokens } from "../tokens.ts";
import { initialWallet, walletClient } from "../wallet.ts";
import { OtherJigs } from "./Plates.tsx";
import "./tool.css";
import "./rent.css";

type Filter = "all" | "close" | "withdraw";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "all" },
  { value: "close", label: "close" },
  { value: "withdraw", label: "extra rent" },
];

type Scan =
  | { status: "idle" }
  | { status: "scanning" }
  | { status: "ready"; reclaims: Reclaim[]; skipped: Skipped[]; balance: Lamports }
  | { status: "error"; message: string };

function TokenLabel({ mint, token }: { mint: string; token: TokenInfo | undefined }) {
  return (
    <span className="token" title={token?.name ?? mint}>
      {token?.icon ? (
        <img src={token.icon} alt="" width={18} height={18} loading="lazy" />
      ) : (
        <i aria-hidden="true" />
      )}
      {token?.symbol ?? short(mint)}
    </span>
  );
}

export default function Rent() {
  const connected = useConnectedWallet(walletClient);

  const [viewing] = useState(initialWallet);
  const owner = connected ? address(connected.account.address) : viewing;

  const [scan, setScan] = useState<Scan>({ status: "idle" });
  const [excluded, setExcluded] = useState<ReadonlySet<Address>>(new Set());
  const [filter, setFilter] = useState<Filter>("all");
  const [rescan, setRescan] = useState(0);
  const price = useSolPrice();

  useEffect(() => {
    let live = true;
    setExcluded(new Set());
    async function load(wallet: Address) {
      setScan({ status: "scanning" });
      try {
        const [found, { value }] = await Promise.all([
          findReclaims(rpc, wallet),
          rpc.getBalance(wallet).send(),
        ]);
        if (live) setScan({ status: "ready", ...found, balance: value });
      } catch {
        if (live)
          setScan({
            status: "error",
            message: "Could not check this wallet. Try again in a moment.",
          });
      }
    }
    if (owner) void load(owner);
    else setScan({ status: "idle" });
    return () => {
      live = false;
    };
  }, [owner, rescan]);

  const selected = useMemo(
    () =>
      scan.status === "ready"
        ? scan.reclaims.filter((reclaim) => !excluded.has(reclaim.address))
        : [],
    [scan, excluded],
  );
  const items = useMemo<Item[]>(
    () =>
      selected.map((reclaim) => ({
        address: reclaim.address,
        lamports: reclaim.lamports,
        instruction: (signer) => getReclaimInstruction(reclaim, signer),
      })),
    [selected],
  );
  const signing = useSigning({
    owner,
    items,
    balance: scan.status === "ready" ? scan.balance : null,
    maxPerTransaction: MAX_RECLAIMS_PER_TRANSACTION,
    resetKey: rescan,
  });
  const { batches, started, locked } = signing;

  const total = lamports(selected.reduce((sum, reclaim) => sum + reclaim.lamports, 0n));
  const counted = useCountUp(signing.returned);

  function toggle(account: Address) {
    if (locked) return;
    signing.unstop();
    setExcluded((existing) => {
      const updated = new Set(existing);
      if (updated.has(account)) updated.delete(account);
      else updated.add(account);
      return updated;
    });
  }

  const reclaims = scan.status === "ready" ? scan.reclaims : [];
  const closing = selected.filter((reclaim) => reclaim.action === "close").length;
  const tokens = useTokens(reclaims.map((reclaim) => reclaim.mint));
  const nothing = owner !== null && scan.status === "ready" && reclaims.length === 0;
  const rows = reclaims.filter((reclaim) => filter === "all" || reclaim.action === filter);

  return (
    <section className={nothing ? "flow solo" : "flow"}>
      <div className="panel main">
        {!owner && (
          <div className="empty">
            <h1>See what comes back before you sign.</h1>
            <p className="muted-text">
              Connect a wallet to scan its token accounts. Empty ones get closed, the ones you keep
              give back their extra rent. Your tokens never move.
            </p>
          </div>
        )}

        {owner && scan.status === "scanning" && (
          <p className="status mono">checking {short(owner)}…</p>
        )}
        {scan.status === "error" && (
          <p className="status error mono" role="alert">
            {scan.message}
          </p>
        )}

        {owner && scan.status === "ready" && reclaims.length === 0 && (
          <div className="empty">
            <h1>Nothing to reclaim.</h1>
            <p className="muted-text">
              {short(owner)} has no empty token accounts and no extra rent to pull. Check again
              after Solana lowers rent again.
            </p>
          </div>
        )}

        {scan.status === "ready" && reclaims.length > 0 && (
          <>
            <div className="dim mono">
              <i />
              <span>{started ? "came back to your wallet" : "comes back to your wallet"}</span>
              <i />
            </div>
            <div className="amount">
              {sol(started ? counted : total)}
              <small className="mono">SOL</small>
            </div>
            {price !== null && (
              <p className="usd mono">≈ {usd(started ? counted : total, price)}</p>
            )}
            <p className="caption mono">
              {started ? `of ${sol(total)} SOL` : "your tokens stay where they are"}
            </p>

            <div className="stats">
              <div>
                <b className="mono">{count(closing)}</b>
                <span>empty accounts get closed</span>
              </div>
              <div>
                <b className="mono">{count(selected.length - closing)}</b>
                <span>accounts with tokens give back extra rent</span>
              </div>
              <div>
                <b className="mono">{batches ? batches.length : "…"}</b>
                <span>{batches?.length === 1 ? "signature" : "signatures"}, one at a time</span>
              </div>
            </div>

            <details className="review">
              <summary>
                Review accounts
                <span className="mono">
                  {selected.length === reclaims.length
                    ? `all ${count(reclaims.length)} selected`
                    : `${count(selected.length)} of ${count(reclaims.length)} selected`}
                </span>
              </summary>
              <div className="filters" role="group" aria-label="Filter accounts">
                {FILTERS.map(({ value, label }) => (
                  <button
                    key={value}
                    aria-pressed={filter === value}
                    onClick={() => setFilter(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="table">
                <table className="mono">
                  <thead>
                    <tr>
                      <th aria-label="include" />
                      <th>token</th>
                      <th>account</th>
                      <th>what happens</th>
                      <th>SOL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((reclaim) => (
                      <tr key={reclaim.address}>
                        <td>
                          <input
                            type="checkbox"
                            checked={!excluded.has(reclaim.address)}
                            onChange={() => toggle(reclaim.address)}
                            disabled={locked}
                            aria-label={`Include ${short(reclaim.address)}`}
                          />
                        </td>
                        <td>
                          <TokenLabel mint={reclaim.mint} token={tokens.get(reclaim.mint)} />
                        </td>
                        <td>{short(reclaim.address)}</td>
                        <td>
                          <span className={reclaim.action === "close" ? "tag close" : "tag"}>
                            {reclaim.action === "close" ? "close" : "extra rent"}
                          </span>
                        </td>
                        <td>{solPrecise(reclaim.lamports)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {scan.skipped.length > 0 && (
                <p className="hint mono">
                  {accounts(scan.skipped.length)} left alone:{" "}
                  {[...new Set(scan.skipped.map((item) => item.reason))].join(", ")}.
                </p>
              )}
            </details>
          </>
        )}
      </div>

      {owner && nothing && <OtherJigs wallet={owner} except="rent" price={price} />}

      {!nothing && (
        <SignPanel
          signing={signing}
          show={scan.status === "ready" && selected.length > 0}
          owner={owner}
          connectText="Connect the wallet you want to clean up."
          price={price}
          onRescan={() => setRescan((value) => value + 1)}
        />
      )}
    </section>
  );
}
