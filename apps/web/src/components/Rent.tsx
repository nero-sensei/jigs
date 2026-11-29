import {
  MAX_RECLAIMS_PER_TRANSACTION,
  type Reclaim,
  type Skipped,
  findReclaims,
  getReclaimInstruction,
} from "@jigs/rent";
import {
  type Address,
  type Lamports,
  type Signature,
  type TransactionSigner,
  address,
  createClient,
  createNoopSigner,
  flattenTransactionPlan,
  isAddress,
  lamports,
} from "@solana/kit";
import { rpcTransactionPlanner, solanaRpc } from "@solana/kit-plugin-rpc";
import {
  useConnect,
  useConnectedWallet,
  useDisconnect,
  useIsWalletReady,
  useWallets,
} from "@solana/kit-plugin-wallet/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Batch, toBatches } from "../batches.ts";
import { friendlyError, sentSignature } from "../errors.ts";
import { accounts, count, sol, solPrecise, usd } from "../format.ts";
import { useSolPrice } from "../price.ts";
import { rpc } from "../rpc.ts";
import { RPC_URL, walletClient } from "../wallet.ts";
import "./rent.css";

const MIN_FEE_BALANCE = 10_000n;
const SIGNATURE_FEE = 5_000n;

type Version = 0 | 1;
type Filter = "all" | "close" | "withdraw";
type Message = Awaited<ReturnType<typeof planBatches>>[number]["message"];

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

interface Plan {
  selected: Reclaim[];
  signer: TransactionSigner | null;
  version: Version;
  batches: Batch<Message>[] | null;
}

type Run =
  | { status: "idle" }
  | { status: "signing"; index: number }
  | { status: "stopped"; index: number; message: string; sent: Signature | null }
  | { status: "done" };

interface Landed {
  signature: Signature;
  lamports: Lamports;
}

const short = (value: string) => `${value.slice(0, 4)}…${value.slice(-4)}`;

async function planBatches(reclaims: Reclaim[], signer: TransactionSigner, version: Version) {
  const client = createClient({ payer: signer }).use(
    rpcTransactionPlanner({ version, maxInstructionsPerTransaction: MAX_RECLAIMS_PER_TRANSACTION }),
  );
  const plan = await client.planTransactions(
    reclaims.map((reclaim) => getReclaimInstruction(reclaim, signer)),
  );
  return toBatches(
    flattenTransactionPlan(plan).map((single) => single.message),
    reclaims,
  );
}

async function landedOk(sent: Signature): Promise<boolean> {
  const { value } = await rpc.getSignatureStatuses([sent]).send();
  const status = value[0];
  return !!status && status.err === null && status.confirmationStatus !== "processed";
}

function useCountUp(target: bigint): Lamports {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = from.current;
    let frame = 0;
    if (target <= start || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      from.current = target;
      setShown(target);
    } else {
      const began = performance.now();
      frame = requestAnimationFrame(function step(now) {
        const t = Math.min(1, (now - began) / 600);
        const eased = 1 - (1 - t) ** 3;
        from.current = start + BigInt(Math.round(Number(target - start) * eased));
        setShown(from.current);
        if (t < 1) frame = requestAnimationFrame(step);
      });
    }
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return lamports(shown);
}

function initialWallet(): Address | null {
  const value = new URLSearchParams(location.search).get("wallet");
  return value && isAddress(value) ? address(value) : null;
}

export default function Rent() {
  const ready = useIsWalletReady(walletClient);
  const wallets = useWallets(walletClient);
  const connected = useConnectedWallet(walletClient);
  const connect = useConnect(walletClient);
  const disconnect = useDisconnect(walletClient);

  const [viewing] = useState(initialWallet);
  const owner = connected ? address(connected.account.address) : viewing;
  const signer = connected?.signer ?? null;
  const [hardware, setHardware] = useState(() => localStorage.getItem("hardware") === "1");
  const version: Version =
    hardware || connected?.supportedTransactionVersions.has(1) === false ? 0 : 1;

  const [scan, setScan] = useState<Scan>({ status: "idle" });
  const [excluded, setExcluded] = useState<ReadonlySet<Address>>(new Set());
  const [filter, setFilter] = useState<Filter>("all");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [run, setRun] = useState<Run>({ status: "idle" });
  const [landed, setLanded] = useState<Landed[]>([]);
  const [rescan, setRescan] = useState(0);
  const runId = useRef(0);
  const price = useSolPrice();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    runId.current += 1;
    setRun({ status: "idle" });
    setLanded([]);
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

  useEffect(() => {
    let live = true;
    async function prepare(wallet: Address) {
      let batches: Batch<Message>[] | null = [];
      try {
        if (selected.length > 0)
          batches = await planBatches(selected, signer ?? createNoopSigner(wallet), version);
      } catch {
        batches = null;
      }
      if (live) setPlan({ selected, signer, version, batches });
    }
    if (owner) void prepare(owner);
    return () => {
      live = false;
    };
  }, [selected, signer, owner, version]);

  const current = plan?.selected === selected && plan.signer === signer && plan.version === version;
  const batches = current ? plan.batches : null;
  const total = lamports(selected.reduce((sum, reclaim) => sum + reclaim.lamports, 0n));
  const returned = lamports(landed.reduce((sum, item) => sum + item.lamports, 0n));
  const counted = useCountUp(returned);
  const started = run.status !== "idle";
  const next = run.status === "signing" || run.status === "stopped" ? run.index : landed.length;
  const lowBalance = scan.status === "ready" && scan.balance < MIN_FEE_BALANCE;

  async function sign(from: number, pending: Signature | null) {
    if (!signer || !batches || busy) return;
    const id = ++runId.current;
    setBusy(true);
    try {
      let index = from;
      const first = batches[index];
      if (pending && first && (await landedOk(pending).catch(() => false))) {
        if (runId.current !== id) return;
        setLanded((items) => [...items, { signature: pending, lamports: first.lamports }]);
        index += 1;
      }
      const sender = createClient({ payer: signer }).use(
        solanaRpc({ rpcUrl: RPC_URL, maxConcurrency: 1 }),
      );
      for (; index < batches.length; index++) {
        const batch = batches[index];
        if (!batch) break;
        setRun({ status: "signing", index });
        let sent: Signature;
        try {
          sent = (await sender.sendTransaction(batch.message)).context.signature;
        } catch (error) {
          const maybe = sentSignature(error);
          if (maybe && (await landedOk(maybe).catch(() => false))) sent = maybe;
          else {
            if (runId.current === id)
              setRun({ status: "stopped", index, message: friendlyError(error), sent: maybe });
            return;
          }
        }
        if (runId.current !== id) return;
        const item = { signature: sent, lamports: batch.lamports };
        setLanded((items) => [...items, item]);
      }
      if (runId.current === id) setRun({ status: "done" });
    } finally {
      setBusy(false);
    }
  }

  function toggle(account: Address) {
    setExcluded((existing) => {
      const updated = new Set(existing);
      if (updated.has(account)) updated.delete(account);
      else updated.add(account);
      return updated;
    });
  }

  const reclaims = scan.status === "ready" ? scan.reclaims : [];
  const closing = selected.filter((reclaim) => reclaim.action === "close").length;
  const rows = reclaims.filter((reclaim) => filter === "all" || reclaim.action === filter);

  return (
    <section className="flow">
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
                      <th>mint</th>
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
                            disabled={started}
                            aria-label={`Include ${short(reclaim.address)}`}
                          />
                        </td>
                        <td>{short(reclaim.mint)}</td>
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

      <aside className="side">
        <div className="panel">
          {!connected && (
            <>
              <div className="label mono">
                <span>connect</span>
                <span>{ready ? `${wallets.length} found` : "looking…"}</span>
              </div>
              {ready && wallets.length === 0 && (
                <p className="muted-text">
                  No Solana wallet in this browser. Install one, then come back.
                </p>
              )}
              <div className="wallets">
                {wallets.map((wallet) => (
                  <button
                    key={wallet.name}
                    className="wallet"
                    onClick={() => connect.dispatch(wallet)}
                  >
                    <img src={wallet.icon} alt="" width={22} height={22} />
                    <span>{wallet.name}</span>
                  </button>
                ))}
              </div>
              {connect.error !== undefined && (
                <p className="status error mono" role="alert">
                  Could not connect. Approve the request in your wallet and try again.
                </p>
              )}
            </>
          )}

          {connected && scan.status === "ready" && selected.length > 0 && (
            <>
              <div className="label mono" aria-live="polite">
                <span>signing</span>
                <span>
                  {landed.length} of {batches ? batches.length : "…"} done
                </span>
              </div>
              {batches && (
                <div
                  className="ticks"
                  style={{ gridTemplateColumns: `repeat(${batches.length}, 1fr)` }}
                >
                  {batches.map((_, index) => (
                    <span
                      key={index}
                      className={
                        index < landed.length
                          ? "done"
                          : index === next && run.status === "signing"
                            ? "now"
                            : ""
                      }
                    />
                  ))}
                </div>
              )}
              {run.status === "done" ||
              run.status === "stopped" ||
              lowBalance ||
              (current && plan?.batches === null) ? (
                <button className="btn secondary" onClick={() => setRescan((value) => value + 1)}>
                  <span>Scan again</span>
                  <span className="mono">
                    {sol(returned)} SOL back{price !== null && ` · ${usd(returned, price)}`}
                  </span>
                </button>
              ) : null}
              {run.status !== "done" && (
                <button
                  className="btn"
                  disabled={!signer || !batches || busy || lowBalance}
                  onClick={() => void sign(next, run.status === "stopped" ? run.sent : null)}
                >
                  <span>
                    {!batches
                      ? "Preparing signatures"
                      : run.status === "signing"
                        ? "Waiting for your wallet"
                        : run.status === "stopped"
                          ? `Continue with ${next + 1} of ${batches.length}`
                          : `Sign ${next + 1} of ${batches.length}`}
                  </span>
                  <span className="mono">
                    {sol(batches?.[next]?.lamports ?? lamports(0n))} SOL
                    {price !== null &&
                      ` · ${usd(batches?.[next]?.lamports ?? lamports(0n), price)}`}
                  </span>
                </button>
              )}
              {plan?.batches === null && current && (
                <p className="status error mono" role="alert">
                  Could not prepare the signatures. Scan again.
                </p>
              )}
              {lowBalance && (
                <p className="status error mono" role="alert">
                  Add a little SOL to pay the first network fee. 0.0001 SOL is enough.
                </p>
              )}
              {run.status === "stopped" && (
                <p className="status error mono" role="alert">
                  {run.message}
                </p>
              )}
              {landed.length > 0 && (
                <ol className="steps">
                  {landed.slice(-5).map((item) => (
                    <li key={item.signature} className="step">
                      <i>✓</i>
                      <span>{sol(item.lamports)} SOL back</span>
                      <a
                        className="mono"
                        href={`https://solscan.io/tx/${item.signature}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {short(item.signature)}
                      </a>
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </div>

        {connected && (
          <div className="panel kv mono">
            <div>
              <span>wallet</span>
              <b>{connected.wallet.name}</b>
            </div>
            <div>
              <span>address</span>
              <b>{short(connected.account.address)}</b>
            </div>
            {batches && batches.length > 0 && (
              <div>
                <span>network fee</span>
                <b>{solPrecise(lamports(SIGNATURE_FEE * BigInt(batches.length)))} SOL total</b>
              </div>
            )}
            <div>
              <span>our fee</span>
              <b>none</b>
            </div>
            <label className="toggle">
              <input
                type="checkbox"
                checked={hardware}
                disabled={started}
                onChange={(event) => {
                  localStorage.setItem("hardware", event.target.checked ? "1" : "0");
                  setHardware(event.target.checked);
                }}
              />
              <span>Hardware wallet (Ledger, Keystone): use smaller transactions</span>
            </label>
            <button
              className="link"
              onClick={() => disconnect.dispatch()}
              disabled={run.status === "signing"}
            >
              disconnect
            </button>
          </div>
        )}
      </aside>
    </section>
  );
}
