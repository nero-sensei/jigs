import {
  MAX_RECLAIMS_PER_TRANSACTION,
  type Reclaim,
  type Skipped,
  findReclaims,
  getReclaimInstruction,
} from "@jigs/rent";
import { type Address, type Lamports, lamports } from "@solana/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { accounts, count, short, solPrecise } from "../format.ts";
import { useSolPrice } from "../price.ts";
import { rpc } from "../rpc.ts";
import type { Item } from "../signing/batches.ts";
import SignPanel from "../signing/SignPanel.tsx";
import { useSigning } from "../signing/useSigning.ts";
import { type TokenInfo, useTokens } from "../tokens.ts";
import { useOwner } from "../wallet.ts";
import Amount from "./Amount.tsx";
import { OtherJigs } from "./Plates.tsx";
import "./tool.css";
import "./rent.css";

type Scan =
  | { status: "idle" }
  | { status: "scanning" }
  | { status: "ready"; reclaims: Reclaim[]; skipped: Skipped[]; balance: Lamports }
  | { status: "error" };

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
  const { ready: walletReady, owner, replaced } = useOwner();
  const [scan, setScan] = useState<Scan>({ status: "idle" });
  const [rescan, setRescan] = useState(0);
  const price = useSolPrice();

  useEffect(() => {
    let live = true;
    async function load(wallet: Address) {
      setScan({ status: "scanning" });
      try {
        const [found, { value }] = await Promise.all([
          findReclaims(rpc, wallet),
          rpc.getBalance(wallet).send(),
        ]);
        if (live) setScan({ status: "ready", ...found, balance: value });
      } catch {
        if (live) setScan({ status: "error" });
      }
    }
    if (owner) void load(owner);
    else setScan({ status: "idle" });
    return () => {
      live = false;
    };
  }, [owner, rescan]);

  const reclaims = useMemo(() => (scan.status === "ready" ? scan.reclaims : []), [scan]);
  const items = useMemo<Item[]>(
    () =>
      reclaims.map((reclaim) => ({
        address: reclaim.address,
        lamports: reclaim.lamports,
        instruction: (signer) => getReclaimInstruction(reclaim, signer),
      })),
    [reclaims],
  );
  const signing = useSigning({
    owner,
    items,
    balance: scan.status === "ready" ? scan.balance : null,
    maxPerTransaction: MAX_RECLAIMS_PER_TRANSACTION,
    resetKey: rescan,
  });
  const { batches, excluded, locked } = signing;

  const selected = reclaims.filter((reclaim) => !excluded.has(reclaim.address));
  const total = lamports(selected.reduce((sum, reclaim) => sum + reclaim.lamports, 0n));
  const closing = selected.filter((reclaim) => reclaim.action === "close").length;
  const tokens = useTokens(reclaims.map((reclaim) => reclaim.mint));
  const nothing = owner !== null && scan.status === "ready" && reclaims.length === 0;

  if (!walletReady) return null;

  return (
    <section className={nothing ? "flow solo" : "flow"}>
      <div className="panel">
        {replaced && owner && (
          <p className="status mono">
            Showing your connected wallet {short(owner)}, not {short(replaced)}.
          </p>
        )}

        {!owner && (
          <div className="empty">
            <h1>See what comes back before you sign.</h1>
            <p className="muted-text">
              Connect a wallet to check its token accounts. Empty ones get closed, the ones you keep
              give back their extra rent. Your tokens never move. Or{" "}
              <a href="/">check any address</a> first.
            </p>
          </div>
        )}

        {owner && scan.status === "scanning" && (
          <p className="status mono">checking {short(owner)}…</p>
        )}
        {scan.status === "error" && (
          <>
            <p className="status error mono" role="alert">
              Could not check this wallet. Try again in a moment.
            </p>
            <button className="btn secondary" onClick={() => setRescan((value) => value + 1)}>
              <span>Check again</span>
            </button>
          </>
        )}

        {owner && nothing && (
          <div className="empty">
            <h1>Nothing to reclaim.</h1>
            <p className="muted-text">
              Checked {short(owner)}: no empty token accounts and no extra rent. Nothing is owed
              here.
            </p>
          </div>
        )}

        {scan.status === "ready" && reclaims.length > 0 && (
          <>
            <Amount
              total={total}
              returned={signing.returned}
              started={signing.started}
              price={price}
              caption="your tokens stay where they are"
            />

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
                    {reclaims.map((reclaim) => (
                      <tr key={reclaim.address}>
                        <td>
                          <input
                            type="checkbox"
                            checked={!excluded.has(reclaim.address)}
                            onChange={() => signing.toggle(reclaim.address)}
                            disabled={locked}
                            aria-label={`Include ${short(reclaim.address)}`}
                          />
                        </td>
                        <td>
                          <TokenLabel mint={reclaim.mint} token={tokens.get(reclaim.mint)} />
                        </td>
                        <td>{short(reclaim.address)}</td>
                        <td>
                          <span className="tag">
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
          ready={scan.status === "ready" || !owner}
          selected={selected.length}
          owner={owner}
          connectText="Connect the wallet you want to clean up."
          price={price}
          onRescan={() => setRescan((value) => value + 1)}
        />
      )}
    </section>
  );
}
