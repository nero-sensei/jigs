import { lamports } from "@solana/kit";
import WalletButton from "../components/WalletButton.tsx";
import { short, sol, usd } from "../format.ts";
import type { Signing } from "./useSigning.ts";
import "../components/tool.css";
import "./signing.css";

export default function SignPanel({
  signing,
  show,
  owner,
  connectText,
  price,
  onRescan,
}: {
  signing: Signing;
  show: boolean;
  owner: string | null;
  connectText: string;
  price: number | null;
  onRescan: () => void;
}) {
  const { batches, run, landed, next, started, returned, version } = signing;
  return (
    <aside className="side">
      <div className="panel">
        {!signing.connected && (
          <div className="connect-panel">
            <p className="muted-text">{owner ? "Connect this wallet to sign." : connectText}</p>
            <WalletButton />
          </div>
        )}

        {signing.connected && show && (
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
            signing.lowBalance ||
            signing.failed ? (
              <button className="btn secondary" onClick={onRescan}>
                <span>Scan again</span>
                {started && (
                  <span className="mono">
                    {sol(returned)} SOL back{price !== null && ` · ${usd(returned, price)}`}
                  </span>
                )}
              </button>
            ) : null}
            {run.status !== "done" && (
              <button
                className="btn"
                disabled={!signing.signer || !batches || signing.busy || signing.lowBalance}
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
                <span className="mono">
                  {sol(batches?.[next]?.lamports ?? lamports(0n))} SOL
                  {price !== null && ` · ${usd(batches?.[next]?.lamports ?? lamports(0n), price)}`}
                </span>
              </button>
            )}
            {signing.failed && (
              <p className="status error mono" role="alert">
                Could not prepare the signatures. Scan again.
              </p>
            )}
            {signing.lowBalance && (
              <p className="status error mono" role="alert">
                Add a little SOL to pay the first network fee. 0.0001 SOL is enough.
              </p>
            )}
            {run.status === "stopped" && (
              <p className="status error mono" role="alert">
                {run.message}
              </p>
            )}
            {run.status === "stopped" && version === 1 && landed.length === 0 && (
              <button
                className="btn secondary"
                onClick={() => {
                  signing.split();
                  onRescan();
                }}
              >
                <span>Split into smaller signatures</span>
              </button>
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
    </aside>
  );
}
