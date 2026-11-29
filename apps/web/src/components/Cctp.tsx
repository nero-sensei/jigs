import {
  type Attestation,
  type EventAccount,
  MAX_RECLAIMS_PER_TRANSACTION,
  fetchAttestation,
  findEventAccounts,
  getReclaimInstruction,
  isUnlocked,
} from "@jigs/cctp";
import { type Address, type Lamports, address, lamports } from "@solana/kit";
import { useConnectedWallet } from "@solana/kit-plugin-wallet/react";
import { useEffect, useMemo, useState } from "react";
import { useCountUp } from "../countUp.ts";
import { count, short, sol, solPrecise, usd } from "../format.ts";
import { useSolPrice } from "../price.ts";
import { rpc } from "../rpc.ts";
import type { Item } from "../signing/batches.ts";
import SignPanel from "../signing/SignPanel.tsx";
import { useSigning } from "../signing/useSigning.ts";
import { initialWallet, walletClient } from "../wallet.ts";
import { OtherJigs } from "./Plates.tsx";
import "./tool.css";

const CIRCLE_CONCURRENCY = 4;

type Scan =
  | { status: "idle" }
  | { status: "scanning" }
  | { status: "ready"; accounts: EventAccount[]; unlocked: ReadonlySet<Address>; balance: Lamports }
  | { status: "error"; message: string };

type Check = Attestation | "missing" | "failed";

const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });

function statusOf(account: EventAccount, unlocked: boolean, check: Check | undefined) {
  if (!unlocked && account.unlocksAt !== null)
    return `unlocks ${day.format(account.unlocksAt * 1000)}`;
  if (check === undefined) return "checking";
  if (check === "missing") return "not signed by Circle yet";
  if (check === "failed") return "Circle did not answer";
  return "ready";
}

export default function Cctp() {
  const connected = useConnectedWallet(walletClient);

  const [viewing] = useState(initialWallet);
  const owner = connected ? address(connected.account.address) : viewing;

  const [scan, setScan] = useState<Scan>({ status: "idle" });
  const [checks, setChecks] = useState<ReadonlyMap<Address, Check>>(new Map());
  const [excluded, setExcluded] = useState<ReadonlySet<Address>>(new Set());
  const [rescan, setRescan] = useState(0);
  const price = useSolPrice();

  useEffect(() => {
    let live = true;
    setExcluded(new Set());
    setChecks(new Map());
    async function check(queue: EventAccount[]) {
      await Promise.all(
        Array.from({ length: CIRCLE_CONCURRENCY }, async () => {
          for (let account = queue.shift(); account; account = queue.shift()) {
            const result: Check = await fetchAttestation(rpc, account).then(
              (attestation) => attestation ?? "missing",
              () => "failed",
            );
            if (!live) return;
            const { address: key } = account;
            setChecks((existing) => new Map(existing).set(key, result));
          }
        }),
      );
    }
    async function load(wallet: Address) {
      setScan({ status: "scanning" });
      try {
        const [found, { value }] = await Promise.all([
          findEventAccounts(rpc, wallet),
          rpc.getBalance(wallet).send(),
        ]);
        if (!live) return;
        const now = Math.floor(Date.now() / 1000);
        const open = found.filter((account) => isUnlocked(account, now));
        setScan({
          status: "ready",
          accounts: found,
          unlocked: new Set(open.map((account) => account.address)),
          balance: value,
        });
        await check(open);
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

  const found = useMemo(() => (scan.status === "ready" ? scan.accounts : []), [scan]);
  const unlocked = scan.status === "ready" ? scan.unlocked : new Set<Address>();
  const checking = scan.status === "ready" && checks.size < unlocked.size;
  const ready = useMemo(
    () =>
      checking
        ? []
        : found.flatMap((account) => {
            const check = checks.get(account.address);
            return typeof check === "object" ? [{ account, attestation: check }] : [];
          }),
    [checking, found, checks],
  );
  const selected = useMemo(
    () => ready.filter(({ account }) => !excluded.has(account.address)),
    [ready, excluded],
  );
  const items = useMemo<Item[]>(
    () =>
      selected.map(({ account, attestation }) => ({
        address: account.address,
        lamports: account.lamports,
        instruction: (signer) => getReclaimInstruction(account, attestation, signer),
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

  const total = lamports(items.reduce((sum, item) => sum + item.lamports, 0n));
  const counted = useCountUp(signing.returned);
  const later = found.length - ready.length;
  const failed = [...checks.values()].filter((check) => check === "failed").length;

  const nothing = owner !== null && scan.status === "ready" && !checking && ready.length === 0;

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

  return (
    <section className={nothing ? "flow solo" : "flow"}>
      <div className="panel main">
        {!owner && (
          <div className="empty">
            <h1>Get back the SOL your USDC bridges left behind.</h1>
            <p className="muted-text">
              Every time you send USDC out of Solana through Circle's bridge, about 0.003 SOL of
              yours stays behind in an account. Connect the wallet that sent it to take it back.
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
        {checking && (
          <p className="status mono" aria-live="polite">
            checking with Circle {count(checks.size)} / {count(unlocked.size)}…
          </p>
        )}

        {owner && scan.status === "ready" && found.length === 0 && (
          <div className="empty">
            <h1>Nothing to reclaim.</h1>
            <p className="muted-text">
              Checked {short(owner)} for bridge accounts. None are holding your SOL. They only
              appear after you send USDC out of Solana.
            </p>
          </div>
        )}

        {owner && nothing && found.length > 0 && (
          <div className="empty">
            <h1>Nothing to close yet.</h1>
            <p className="muted-text">
              Checked {short(owner)}. Circle keeps new bridge accounts open for 5 days and only
              signed ones can be closed. Come back after the unlock date.
            </p>
          </div>
        )}

        {scan.status === "ready" && ready.length > 0 && (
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
              {started ? `of ${sol(total)} SOL` : "your bridged USDC is not affected"}
            </p>

            <div className="stats">
              <div>
                <b className="mono">{count(selected.length)}</b>
                <span>bridge accounts get closed</span>
              </div>
              <div>
                <b className="mono">{count(later)}</b>
                <span>can be closed later</span>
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
                  {selected.length === ready.length
                    ? `all ${count(ready.length)} selected`
                    : `${count(selected.length)} of ${count(ready.length)} selected`}
                </span>
              </summary>
              <div className="table">
                <table className="mono">
                  <thead>
                    <tr>
                      <th aria-label="include" />
                      <th>bridge</th>
                      <th>account</th>
                      <th>status</th>
                      <th>SOL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {found.map((account) => {
                      const status = statusOf(
                        account,
                        unlocked.has(account.address),
                        checks.get(account.address),
                      );
                      const closable = status === "ready";
                      return (
                        <tr key={account.address}>
                          <td>
                            <input
                              type="checkbox"
                              checked={closable && !excluded.has(account.address)}
                              onChange={() => toggle(account.address)}
                              disabled={locked || !closable}
                              aria-label={`Include ${short(account.address)}`}
                            />
                          </td>
                          <td>CCTP {account.version}</td>
                          <td>{short(account.address)}</td>
                          <td>
                            <span className={closable ? "tag close" : "tag"}>{status}</span>
                          </td>
                          <td>{solPrecise(account.lamports)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {found.length > unlocked.size && (
                <p className="hint mono">
                  Circle keeps new bridge accounts open for 5 days. Come back after the unlock date.
                </p>
              )}
            </details>
          </>
        )}

        {failed > 0 && !checking && !locked && (
          <button className="btn secondary" onClick={() => setRescan((value) => value + 1)}>
            <span>Ask Circle again</span>
            <span className="mono">{count(failed)} did not answer</span>
          </button>
        )}
      </div>

      {owner && nothing && <OtherJigs wallet={owner} except="cctp" price={price} />}

      {!nothing && (
        <SignPanel
          signing={signing}
          show={scan.status === "ready" && selected.length > 0}
          owner={owner}
          connectText="Connect the wallet that sent your USDC."
          price={price}
          onRescan={() => setRescan((value) => value + 1)}
        />
      )}
    </section>
  );
}
