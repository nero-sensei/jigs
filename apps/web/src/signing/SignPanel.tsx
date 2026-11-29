import WalletButton from "../components/WalletButton.tsx";
import { short, sol, usd } from "../format.ts";
import type { Signing } from "./useSigning.ts";
import "../components/tool.css";
import "./signing.css";

export default function SignPanel({
  signing,
  ready,
  selected,
  owner,
  connectText,
  price,
  onRescan,
}: {
  signing: Signing;
  ready: boolean;
  selected: number;
  owner: string | null;
  connectText: string;
  price: bigint | null;
  onRescan: () => void;
}) {
  const { batches, run, landed, next, started, returned } = signing;
  const amount = batches?.[next]?.lamports;

  if (signing.connected && !ready) return null;

  return (
    <aside className="side">
      <div className="panel">
        {!signing.connected && (
          <div className="connect-panel">
            <p className="muted-text">{owner ? "Connect this wallet to sign." : connectText}</p>
            <WalletButton />
          </div>
        )}

        {signing.connected && selected === 0 && !started && (
          <p className="muted-text">Tick at least one account to sign.</p>
        )}

        {signing.connected && (selected > 0 || started) && (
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
            {(run.status === "done" ||
              run.status === "stopped" ||
              signing.lowBalance ||
              signing.failed) && (
              <button className="btn secondary" onClick={onRescan}>
                <span>Check again</span>
                {started && (
                  <span className="mono">
                    {sol(returned)} SOL back{price !== null && ` · ${usd(returned, price)}`}
                  </span>
                )}
              </button>
            )}
            {run.status !== "done" && (
              <button
                className="btn"
                disabled={!signing.canSign || !batches || signing.busy || signing.lowBalance}
                onClick={signing.sign}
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
                {amount !== undefined && (
                  <span className="mono">
                    {sol(amount)} SOL{price !== null && ` · ${usd(amount, price)}`}
                  </span>
                )}
              </button>
            )}
            {signing.failed && (
              <p className="status error mono" role="alert">
                Could not prepare the signatures. Check again.
              </p>
            )}
            {signing.lowBalance && (
              <p className="status error mono" role="alert">
                Add a little SOL to pay the network fee. 0.0001 SOL is plenty.
              </p>
            )}
            {run.status === "stopped" && (
              <p className="status error mono" role="alert">
                {run.message}
              </p>
            )}
            {run.status === "stopped" && signing.version === 1 && !signing.locked && (
              <button className="btn secondary" onClick={signing.split}>
                <span>Split into smaller signatures</span>
              </button>
            )}
            {started && (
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
    </aside>
  );
}
