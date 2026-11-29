import {
  type Attestation,
  type EventAccount,
  MAX_RECLAIMS_PER_TRANSACTION,
  fetchAttestation,
  findEventAccounts,
  getReclaimInstruction,
  isUnlocked,
} from "@jigs/cctp";
import { type Address, type Lamports, lamports } from "@solana/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { count, short, solPrecise } from "../format.ts";
import { useSolPrice } from "../price.ts";
import { rpc } from "../rpc.ts";
import type { Item } from "../signing/batches.ts";
import SignPanel from "../signing/SignPanel.tsx";
import { useSigning } from "../signing/useSigning.ts";
import { useOwner } from "../wallet.ts";
import Amount from "./Amount.tsx";
import { OtherJigs } from "./Plates.tsx";
import "./tool.css";

const CIRCLE_CONCURRENCY = 4;

type Scan =
  | { status: "idle" }
  | { status: "scanning" }
  | { status: "ready"; accounts: EventAccount[]; unlocked: ReadonlySet<Address>; balance: Lamports }
  | { status: "error" };

type Check = Attestation | "missing" | "failed";

const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });

function statusOf(account: EventAccount, unlocked: boolean, check: Check | undefined) {
  if (!unlocked && account.unlocksAt !== null)
    return `unlocks ${day.format(account.unlocksAt * 1000)}`;
  if (check === "missing") return "not signed by Circle yet";
  if (check === "failed") return "could not check";
  return "ready";
}

export default function Cctp() {
  const { ready: walletReady, owner, replaced } = useOwner();
  const [scan, setScan] = useState<Scan>({ status: "idle" });
  const [checks, setChecks] = useState<ReadonlyMap<Address, Check>>(new Map());
  const [queue, setQueue] = useState<EventAccount[]>([]);
  const [rescan, setRescan] = useState(0);
  const price = useSolPrice();

  useEffect(() => {
    let live = true;
    setQueue([]);
    setChecks(new Map());
    async function load(wallet: Address) {
      setScan({ status: "scanning" });
      try {
        const [found, { value }] = await Promise.all([
          findEventAccounts(rpc, wallet),
          rpc.getBalance(wallet).send(),
        ]);
        if (!live) return;
        const open = found.filter((account) => isUnlocked(account));
        setQueue(open);
        setScan({
          status: "ready",
          accounts: found,
          unlocked: new Set(open.map((account) => account.address)),
          balance: value,
        });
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

  useEffect(() => {
    let live = true;
    const pending = [...queue];
    for (let worker = 0; worker < CIRCLE_CONCURRENCY; worker++) {
      void (async () => {
        for (let account = pending.shift(); account; account = pending.shift()) {
          const result: Check = await fetchAttestation(rpc, account).then(
            (attestation) => attestation ?? "missing",
            () => "failed",
          );
          if (!live) return;
          const { address: key } = account;
          setChecks((existing) => new Map(existing).set(key, result));
        }
      })();
    }
    return () => {
      live = false;
    };
  }, [queue]);

  const found = useMemo(() => (scan.status === "ready" ? scan.accounts : []), [scan]);
  const unlocked = scan.status === "ready" ? scan.unlocked : new Set<Address>();
  const checking = scan.status === "ready" && [...unlocked].some((key) => !checks.has(key));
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
  const items = useMemo<Item[]>(
    () =>
      ready.map(({ account, attestation }) => ({
        address: account.address,
        lamports: account.lamports,
        instruction: (signer) => getReclaimInstruction(account, attestation, signer),
      })),
    [ready],
  );
  const signing = useSigning({
    owner,
    items,
    balance: scan.status === "ready" ? scan.balance : null,
    maxPerTransaction: MAX_RECLAIMS_PER_TRANSACTION,
    resetKey: rescan,
  });
  const { batches, excluded, locked } = signing;

  const selected = ready.filter(({ account }) => !excluded.has(account.address));
  const total = lamports(selected.reduce((sum, { account }) => sum + account.lamports, 0n));
  const failed = found.filter((account) => checks.get(account.address) === "failed");
  const later = found.length - ready.length - failed.length;
  const firstUnlock = Math.min(
    ...found.flatMap((account) =>
      unlocked.has(account.address) || account.unlocksAt === null ? [] : [account.unlocksAt],
    ),
  );
  const nothing = owner !== null && scan.status === "ready" && !checking && ready.length === 0;

  function retryFailed() {
    setChecks((existing) => new Map([...existing].filter(([, check]) => check !== "failed")));
    setQueue(failed);
  }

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
            <h1>Get back the SOL your USDC bridges left behind.</h1>
            <p className="muted-text">
              Every time you send USDC out of Solana through Circle's bridge, about 0.003 SOL of
              yours stays behind in an account. Connect the wallet that sent it to take it back. Or{" "}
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
        {checking && (
          <p className="status mono">
            checking with Circle {count(checks.size)} / {count(unlocked.size)}…
          </p>
        )}

        {owner && nothing && found.length === 0 && (
          <div className="empty">
            <h1>Nothing to reclaim.</h1>
            <p className="muted-text">
              Checked {short(owner)} for bridge accounts. None are holding your SOL, nothing is owed
              here.
            </p>
          </div>
        )}

        {owner && nothing && found.length > 0 && (
          <div className="empty">
            <h1>Nothing to close yet.</h1>
            <p className="muted-text">
              Checked {short(owner)}.{" "}
              {failed.length > 0
                ? `Could not check ${count(failed.length)} of its bridge accounts.`
                : Number.isFinite(firstUnlock)
                  ? `The first bridge account unlocks ${day.format(firstUnlock * 1000)}. Circle keeps new ones open for 5 days.`
                  : "Circle has not signed its bridge accounts yet. Check again later."}
            </p>
          </div>
        )}

        {scan.status === "ready" && ready.length > 0 && (
          <>
            <Amount
              total={total}
              returned={signing.returned}
              started={signing.started}
              price={price}
              caption="your bridged USDC is not affected"
            />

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
                              onChange={() => signing.toggle(account.address)}
                              disabled={locked || !closable}
                              aria-label={`Include ${short(account.address)}`}
                            />
                          </td>
                          <td>CCTP {account.version}</td>
                          <td>{short(account.address)}</td>
                          <td>
                            <span className="tag">{status}</span>
                          </td>
                          <td>{solPrecise(account.lamports)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}

        {failed.length > 0 && !checking && !locked && (
          <button className="btn secondary" onClick={retryFailed}>
            <span>Check again</span>
            <span className="mono">{count(failed.length)} not checked</span>
          </button>
        )}
      </div>

      {owner && nothing && <OtherJigs wallet={owner} except="cctp" price={price} />}

      {!nothing && (
        <SignPanel
          signing={signing}
          ready={(scan.status === "ready" && !checking) || !owner}
          selected={selected.length}
          owner={owner}
          connectText="Connect the wallet that sent your USDC."
          price={price}
          onRescan={() => setRescan((value) => value + 1)}
        />
      )}
    </section>
  );
}
