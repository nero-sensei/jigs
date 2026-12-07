import {
  buildVaultProposal,
  resolveSquadsAddress,
  simulateProposal,
  simulateVaultAction,
} from "@jigs/squads";
import {
  KaminoError,
  type KaminoPool,
  buildKaminoInstructions,
  getKaminoPool,
  getKaminoPosition,
  matchKaminoPool,
} from "@jigs/squads/kamino";
import {
  type Address,
  type Signature,
  address,
  createClient,
  decimalFixedPoint,
  decimalFixedPointToString,
  formatDecimalFixedPoint,
  isAddress,
  rawDecimalFixedPoint,
} from "@solana/kit";
import { solanaRpc } from "@solana/kit-plugin-rpc";
import { useConnectedWallet } from "@solana/kit-plugin-wallet/react";
import type { TargetedSubmitEvent } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { short, sol, usd } from "../format.ts";
import { useSolPrice } from "../price.ts";
import { RPC_URL, rpc } from "../rpc.ts";
import { friendlyError, sentSignature } from "../signing/errors.ts";
import { landedOk } from "../signing/useSigning.ts";
import { walletClient } from "../wallet.ts";
import WalletButton from "./WalletButton.tsx";
import "./tool.css";
import "../signing/signing.css";
import "./squads.css";

const tokenAmount = (raw: bigint, decimals: number) =>
  rawDecimalFixedPoint("unsigned", 64, decimals)(raw);
const display = (raw: bigint, decimals: number) =>
  decimalFixedPointToString(tokenAmount(raw, decimals));
const amountFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 18 });
const pretty = (raw: bigint, decimals: number) =>
  formatDecimalFixedPoint(amountFormat, tokenAmount(raw, decimals));
const assetLabel = (pool: KaminoPool) =>
  pool.wrappedSol ? "WSOL" : (pool.symbol ?? short(pool.asset.mint));
const receiptLabel = (pool: KaminoPool) => (pool.symbol ? `c${pool.symbol}` : "receipts");
const liquidityFormat = new Intl.NumberFormat("en", {
  maximumFractionDigits: 2,
  roundingMode: "floor",
});

class ReviewError extends Error {}

function multisigIssue(cause: unknown) {
  const message = cause instanceof Error ? cause.message : "";
  if (message === "Squads multisig account not found")
    return "Multisig account not found on this network.";
  if (message === "Expected a Squads v4 multisig account")
    return "That is not a Squads v4 address.";
  if (message === "Could not verify this Squad vault from recent activity")
    return "No verified Squad found in recent activity.";
  return null;
}

type Review = {
  proposal: Awaited<ReturnType<typeof buildVaultProposal>>;
  amount: bigint;
  rent: Awaited<ReturnType<typeof simulateProposal>>["spent"];
  pool: KaminoPool;
  vaultIndex: number;
  signer: NonNullable<ReturnType<typeof useConnectedWallet>>["signer"];
};

type Step =
  | { status: "edit" | "checking" }
  | { status: "review" | "signing" | "done"; review: Review }
  | { status: "pending"; signature: Signature };

export default function Squads() {
  const connected = useConnectedWallet(walletClient);
  const signer = connected?.signer;
  const price = useSolPrice();
  const [action, setAction] = useState<"supply" | "redeem">("supply");
  const [squad, setSquad] = useState("");
  const [pool, setPool] = useState("");
  const [poolInfo, setPoolInfo] = useState<{
    key: string;
    pool: KaminoPool | null;
    issue?: string;
  } | null>(null);
  const [position, setPosition] = useState<{
    squad: Address;
    pool: KaminoPool;
    resolved?: Awaited<ReturnType<typeof resolveSquadsAddress>>;
    balance: Awaited<ReturnType<typeof getKaminoPosition>> | null;
    issue?: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ status: "edit" });
  const heading = useRef<HTMLHeadingElement>(null);
  const amountField = useRef<HTMLInputElement>(null);
  const review = "review" in step ? step.review : null;
  const supply = action === "supply";
  const changed = review !== null && review.signer !== signer;
  const squadAddress = squad.trim();
  const poolInput = pool.trim();
  const poolMatch = matchKaminoPool(poolInput);
  const poolPrompt =
    poolMatch?.kind === "listing"
      ? "Open a pool on Kamino and paste its link."
      : "Paste a Kamino pool link or reserve address.";
  const selection = poolMatch?.kind === "reserve" ? poolMatch.selection : null;
  const reserve = selection?.reserve;
  const market = selection?.market;
  const poolKey = reserve ? `${reserve}/${market ?? ""}` : "";
  const loadedPool = poolInfo?.key === poolKey ? poolInfo : null;
  const verifiedPool = loadedPool?.pool;
  const asset = verifiedPool ? assetLabel(verifiedPool) : null;
  const unit = verifiedPool ? (supply ? asset : receiptLabel(verifiedPool)) : null;
  const decimals = verifiedPool
    ? supply
      ? verifiedPool.asset.decimals
      : verifiedPool.receipt.decimals
    : 0;
  const actionIssue =
    verifiedPool &&
    (supply
      ? verifiedPool.supplyIssue
      : verifiedPool.liquidity === 0n
        ? "This reserve has no liquidity for direct redemption."
        : null);
  const target = verifiedPool && isAddress(squadAddress) ? address(squadAddress) : null;
  const vaultPosition =
    position?.squad === target && position.pool === verifiedPool ? position : null;
  const balance = vaultPosition?.balance;
  const fieldIssue = vaultPosition?.issue;
  const max = balance ? (supply ? balance.assets : balance.receipts) : null;

  useEffect(() => {
    if (!reserve) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    void getKaminoPool(rpc, { reserve, ...(market ? { market } : {}) }, signal).then(
      (found) => {
        if (!signal.aborted) setPoolInfo({ key: poolKey, pool: found });
      },
      (cause: unknown) => {
        if (!signal.aborted)
          setPoolInfo({
            key: poolKey,
            pool: null,
            issue:
              cause instanceof KaminoError ? cause.message : "Could not verify pool. Try again.",
          });
      },
    );
    return () => controller.abort();
  }, [reserve, market, poolKey]);

  useEffect(() => {
    setPosition(null);
    if (!target || !verifiedPool) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    void resolveSquadsAddress(rpc, target, signal)
      .then(async (resolved) => {
        signal.throwIfAborted();
        const found = await getKaminoPosition(rpc, resolved.vaultAddress, verifiedPool, signal);
        if (!signal.aborted)
          setPosition({ squad: target, pool: verifiedPool, resolved, balance: found });
      })
      .catch((cause: unknown) => {
        if (!signal.aborted)
          setPosition({
            squad: target,
            pool: verifiedPool,
            balance: null,
            issue: multisigIssue(cause),
          });
      });
    return () => controller.abort();
  }, [target, verifiedPool]);

  useEffect(() => {
    if (step.status === "review" || step.status === "done" || step.status === "pending")
      heading.current?.focus();
  }, [step.status]);

  function edit() {
    setError(null);
    setStep({ status: "edit" });
  }

  async function prepare(event: TargetedSubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!signer || step.status !== "edit") return;
    setError(null);
    if (!isAddress(squadAddress)) {
      setError("Enter a valid Squad address.");
      return;
    }
    if (!selection || !verifiedPool) {
      setError(loadedPool?.issue ?? (selection ? "Wait for the reserve check." : poolPrompt));
      return;
    }
    if (
      !connected.supportedTransactionVersions.has(1) &&
      !connected.supportedTransactionVersions.has(0)
    ) {
      setError("Use a wallet that supports versioned Solana transactions.");
      return;
    }
    const value = new FormData(event.currentTarget).get("amount");
    let amount: bigint;
    try {
      if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim())) throw new Error();
      amount = decimalFixedPoint("unsigned", 64, decimals)(value.trim()).raw;
      if (amount === 0n) throw new Error();
    } catch {
      setError(`Enter an amount above zero with up to ${decimals} decimal places.`);
      return;
    }
    setStep({ status: "checking" });
    try {
      const [selected, freshPool] = await Promise.all([
        vaultPosition?.resolved ?? resolveSquadsAddress(rpc, address(squadAddress)),
        getKaminoPool(rpc, selection),
      ]);
      if (
        freshPool.asset.mint !== verifiedPool.asset.mint ||
        freshPool.asset.program !== verifiedPool.asset.program ||
        freshPool.receipt.mint !== verifiedPool.receipt.mint ||
        freshPool.asset.decimals !== verifiedPool.asset.decimals ||
        freshPool.receipt.decimals !== verifiedPool.receipt.decimals
      ) {
        setPoolInfo({ key: poolKey, pool: freshPool });
        throw new ReviewError(
          "The reserve's tokens changed. Check the pool and enter the amount again.",
        );
      }
      const proposal = await buildVaultProposal(rpc, {
        multisigAddress: selected.multisigAddress,
        creator: signer,
        vaultIndex: selected.vaultIndex,
        version: connected.supportedTransactionVersions.has(1) ? 1 : 0,
        buildInstructions: async (vault) => {
          if (vault !== selected.vaultAddress)
            throw new ReviewError("Could not verify the selected vault.");
          const { assets, receipts } = await getKaminoPosition(rpc, vault, freshPool);
          const available = supply ? assets : receipts;
          if (amount > available)
            throw new ReviewError(
              `This vault has ${pretty(available, decimals)} ${unit} available to ${action}.`,
            );
          const instructions = await buildKaminoInstructions(freshPool, vault, action, amount);
          const issue = await simulateVaultAction(rpc, signer.address, instructions);
          if (issue) throw new ReviewError(`This would fail if executed now. ${issue}`);
          return instructions;
        },
      });
      const opened = await simulateProposal(rpc, signer.address, proposal.message.instructions);
      if (opened.issue) throw new ReviewError(`Creating this proposal would fail. ${opened.issue}`);
      setStep({
        status: "review",
        review: {
          proposal,
          amount,
          rent: opened.spent,
          pool: freshPool,
          signer,
          vaultIndex: selected.vaultIndex,
        },
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      setStep({ status: "edit" });
      setError(
        cause instanceof ReviewError || cause instanceof KaminoError
          ? message
          : (multisigIssue(cause) ??
              (message === "Connected wallet cannot initiate proposals for this Squad"
                ? "This wallet cannot initiate proposals for this Squad. Connect a member with Initiate permission."
                : "Could not check this vault. Try again in a moment.")),
      );
    }
  }

  async function submit() {
    if (!signer || step.status !== "review" || review?.signer !== signer) return;
    setError(null);
    setStep({ status: "signing", review });
    try {
      const sender = createClient({ payer: signer }).use(
        solanaRpc({ rpcUrl: RPC_URL, maxConcurrency: 1 }),
      );
      await sender.sendTransaction(review.proposal.message);
      setStep({ status: "done", review });
    } catch (cause) {
      const signature = sentSignature(cause);
      if (signature) {
        if (await landedOk(signature).catch(() => false)) setStep({ status: "done", review });
        else setStep({ status: "pending", signature });
      } else {
        setStep({ status: "edit" });
        setError(friendlyError(cause));
      }
    }
  }

  return (
    <section className="flow squads">
      <div className="panel">
        <div className="empty">
          <h1>DeFi from your Squad.</h1>
          <p className="muted-text">Prepare a proposal here. Approve and execute in Squads.</p>
        </div>
        <p className="squads-product">
          <img src="/products/kamino.svg" width={20} height={20} alt="" />
          Kamino Lend
        </p>
        <form
          hidden={review !== null || step.status === "pending"}
          onInput={() => {
            if (error) setError(null);
          }}
          onSubmit={(event) => void prepare(event)}
        >
          <fieldset className="squads-fields" disabled={step.status !== "edit"}>
            <label>
              <span>Squad address</span>
              <input
                className="mono"
                autoComplete="off"
                spellcheck={false}
                name="squad"
                value={squad}
                onInput={(event) => setSquad(event.currentTarget.value)}
                placeholder="Paste vault or multisig address"
                aria-describedby={
                  fieldIssue || vaultPosition?.resolved ? "squads-address-status" : undefined
                }
              />
            </label>
            <p className="squads-address-status" id="squads-address-status" aria-live="polite">
              {fieldIssue ? (
                <small>
                  {fieldIssue}{" "}
                  {fieldIssue === "No verified Squad found in recent activity." && (
                    <a href="https://backup.app.squads.so/" target="_blank" rel="noreferrer">
                      Open Squads lookup
                    </a>
                  )}
                </small>
              ) : vaultPosition?.resolved ? (
                <small title={vaultPosition.resolved.vaultAddress}>
                  Account {vaultPosition.resolved.vaultIndex + 1} ·{" "}
                  {short(vaultPosition.resolved.vaultAddress)}
                </small>
              ) : null}
            </p>
            <label>
              <span>Pool</span>
              <input
                className="mono"
                autoComplete="off"
                spellcheck={false}
                name="pool"
                value={pool}
                onInput={(event) => setPool(event.currentTarget.value)}
                placeholder="Kamino link or reserve address"
              />
            </label>
            <div className="squads-pool" aria-live="polite">
              {verifiedPool ? (
                <div className="squads-pool-details">
                  <div>
                    <strong title={verifiedPool.market}>
                      {verifiedPool.marketName ?? short(verifiedPool.market)} ·{" "}
                      <span title={verifiedPool.asset.mint}>{asset}</span>
                    </strong>
                    <a href={verifiedPool.url} target="_blank" rel="noreferrer">
                      View pool
                    </a>
                  </div>
                  <div>
                    <span title={verifiedPool.receipt.mint}>
                      Receipt · {receiptLabel(verifiedPool)}
                    </span>
                    <span>
                      {formatDecimalFixedPoint(
                        liquidityFormat,
                        tokenAmount(verifiedPool.liquidity, verifiedPool.asset.decimals),
                      )}{" "}
                      {asset} available in reserve
                    </span>
                  </div>
                  {verifiedPool.wrappedSol && (
                    <small>Uses wrapped SOL in the vault, not native SOL.</small>
                  )}
                </div>
              ) : selection ? (
                <small>{loadedPool?.issue ?? "Checking pool…"}</small>
              ) : poolInput ? (
                <small>{poolPrompt}</small>
              ) : null}
            </div>
            <div className="squads-actions" role="group" aria-label="Action">
              {(["supply", "redeem"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={action === value}
                  onClick={() => {
                    setAction(value);
                    setError(null);
                  }}
                >
                  {value === "supply" ? "Supply" : "Redeem"}
                </button>
              ))}
            </div>
            <div className="squads-amount-field">
              <div className="squads-amount-label">
                <label htmlFor="squads-amount">Amount</label>
                <small className="mono" aria-live="polite">
                  {max !== null
                    ? `Vault: ${pretty(max, decimals)} ${unit}`
                    : fieldIssue
                      ? ""
                      : balance === null
                        ? "Balance unavailable"
                        : target
                          ? "Checking balance…"
                          : ""}
                </small>
              </div>
              <div className="squads-amount">
                <input
                  ref={amountField}
                  id="squads-amount"
                  className="mono"
                  inputMode="decimal"
                  maxLength={21}
                  name="amount"
                  key={`${action}/${poolKey}/${verifiedPool?.asset.mint ?? ""}/${verifiedPool?.receipt.mint ?? ""}/${decimals}`}
                  aria-describedby={unit ? "squads-amount-unit" : undefined}
                  placeholder="0.00"
                />
                {unit && (
                  <div className="squads-amount-tools">
                    <span className="mono squads-unit" id="squads-amount-unit">
                      {unit}
                    </span>
                    <button
                      type="button"
                      className="squads-inline-button"
                      disabled={!max}
                      onClick={() => {
                        if (!max || !amountField.current) return;
                        amountField.current.value = display(max, decimals);
                        amountField.current.focus();
                        setError(null);
                      }}
                    >
                      Max
                    </button>
                  </div>
                )}
              </div>
            </div>
            {actionIssue && (
              <p className="muted-text" role="status">
                {actionIssue}
              </p>
            )}
            <button
              className="btn secondary"
              type="submit"
              disabled={!signer || step.status !== "edit" || !verifiedPool || Boolean(actionIssue)}
            >
              {step.status === "checking" ? "Checking vault…" : "Review proposal"}
            </button>
          </fieldset>
        </form>
        {review && (
          <dl className="squads-outcome">
            <div>
              <dt>Pool</dt>
              <dd>
                <a href={review.pool.url} target="_blank" rel="noreferrer">
                  {review.pool.marketName ?? short(review.pool.market)} · {assetLabel(review.pool)}
                </a>
              </dd>
            </div>
            <div>
              <dt>Leaves vault</dt>
              <dd>
                {supply && "Up to "}
                {pretty(
                  review.amount,
                  supply ? review.pool.asset.decimals : review.pool.receipt.decimals,
                )}{" "}
                {supply ? assetLabel(review.pool) : receiptLabel(review.pool)}
              </dd>
            </div>
            <div>
              <dt>Vault receives</dt>
              <dd title={supply ? review.pool.receipt.mint : review.pool.asset.mint}>
                {supply ? receiptLabel(review.pool) : `${assetLabel(review.pool)} at redemption`}
              </dd>
            </div>
            <div>
              <dt>Owner</dt>
              <dd title={review.proposal.vaultAddress}>
                Account {review.vaultIndex + 1} ·{" "}
                <span className="mono">{short(review.proposal.vaultAddress)}</span>
              </dd>
            </div>
          </dl>
        )}
        {error && (
          <p className="status error" role="alert">
            {error}
          </p>
        )}
      </div>

      <aside className="side">
        <div className="panel squads-review">
          <h2 ref={heading} tabIndex={-1}>
            {step.status === "done"
              ? "Proposal created"
              : step.status === "pending"
                ? "Confirmation pending"
                : "Proposal review"}
          </h2>
          {step.status === "done" && review ? (
            <>
              <p className="muted-text">
                No votes cast and no funds moved. Share the proposal with your Squad.
              </p>
              <a className="btn" href={review.proposal.squadsUrl} target="_blank" rel="noreferrer">
                Open in Squads
              </a>
              <button className="squads-edit" onClick={edit}>
                Prepare another
              </button>
            </>
          ) : step.status === "pending" ? (
            <>
              <p className="muted-text">
                Could not confirm the signature. Check it before creating another proposal.
              </p>
              <a
                className="btn"
                href={`https://solscan.io/tx/${step.signature}`}
                target="_blank"
                rel="noreferrer"
              >
                Check signature
              </a>
            </>
          ) : review ? (
            <>
              <p className="label mono">
                <span>Approvals needed</span>
                <span>{review.proposal.threshold}</span>
              </p>
              <p className="label mono">
                <span>Simulation</span>
                <span>Passes now</span>
              </p>
              {review.rent !== null && (
                <p className="label mono">
                  <span>You pay</span>
                  <span>
                    {sol(review.rent)} SOL{price !== null && ` ≈ ${usd(review.rent, price)}`}
                  </span>
                </p>
              )}
              <p className="muted-text">Funds move only when Squads executes.</p>
              {review.pool.issuerDelegate && (
                <p className="muted-text">
                  {assetLabel(review.pool)} has an issuer delegate that can transfer or burn tokens.
                </p>
              )}
              {changed && (
                <p className="status error" role="alert">
                  Wallet changed. Review again with the connected wallet.
                </p>
              )}
              <button
                className="btn"
                disabled={changed || step.status === "signing"}
                onClick={() => void submit()}
              >
                {step.status === "signing" ? "Waiting for confirmation…" : "Create proposal"}
              </button>
              <button className="squads-edit" disabled={step.status === "signing"} onClick={edit}>
                Edit proposal
              </button>
            </>
          ) : (
            <>
              <p className="muted-text">
                {signer
                  ? "Check the vault to see what moves and how many approvals are needed."
                  : "Connect the wallet you use to propose in Squads."}
              </p>
              {!signer && (
                <div className="connect-panel">
                  <WalletButton />
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </section>
  );
}
