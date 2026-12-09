import {
  type Address,
  type Lamports,
  type Signature,
  type TransactionSigner,
  createClient,
  createNoopSigner,
  lamports,
} from "@solana/kit";
import { solanaRpc } from "@solana/kit-plugin-rpc";
import { useConnectedWallet } from "@solana/kit-plugin-wallet/react";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { RPC_URL, rpc } from "../rpc.ts";
import { walletClient } from "../wallet.ts";
import { type Batch, type Item, type Version, landing, planBatches } from "./batches.ts";
import { friendlyError, sentSignature } from "./errors.ts";

const MIN_FEE_BALANCE = 10_000n;

type Message = Awaited<ReturnType<typeof planBatches>>[number]["message"];

interface Plan {
  items: Item[];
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

export async function landedOk(sent: Signature): Promise<boolean> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const { value } = await rpc
      .getSignatureStatuses([sent], { searchTransactionHistory: true })
      .send();
    const state = landing(value[0] ?? null);
    if (state !== "pending") return state === "landed";
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return false;
}

export function useSigning({
  owner,
  items,
  balance,
  maxPerTransaction,
  resetKey,
}: {
  owner: Address | null;
  items: Item[];
  balance: Lamports | null;
  maxPerTransaction: number;
  resetKey: number;
}) {
  const connected = useConnectedWallet(walletClient);
  const signer = connected?.signer ?? null;
  const [compact, setCompact] = useState(false);
  const version: Version =
    compact || connected?.supportedTransactionVersions.has(1) === false ? 0 : 1;

  const [plan, setPlan] = useState<Plan | null>(null);
  const [run, setRun] = useState<Run>({ status: "idle" });
  const [landed, setLanded] = useState<Landed[]>([]);
  const [busy, setBusy] = useState(false);
  const [excluded, setExcluded] = useState<ReadonlySet<Address>>(new Set());
  const runId = useRef(0);

  useEffect(() => {
    runId.current += 1;
  }, [signer]);

  useEffect(() => {
    setExcluded(new Set());
  }, [owner]);

  useEffect(() => {
    runId.current += 1;
    setRun({ status: "idle" });
    setLanded([]);
  }, [owner, resetKey]);

  const selected = useMemo(
    () => items.filter((item) => !excluded.has(item.address)),
    [items, excluded],
  );

  const started = landed.length > 0;
  const locked =
    run.status === "signing" || started || (run.status === "stopped" && run.sent !== null);

  useEffect(() => {
    let live = true;
    async function prepare(wallet: Address) {
      let batches: Batch<Message>[] | null = [];
      try {
        if (selected.length > 0)
          batches = await planBatches(
            selected,
            signer ?? createNoopSigner(wallet),
            version,
            maxPerTransaction,
          );
      } catch {
        batches = null;
      }
      if (live) setPlan({ items: selected, signer, version, batches });
    }
    if (owner && !locked) void prepare(owner);
    return () => {
      live = false;
    };
  }, [selected, signer, owner, version, maxPerTransaction, locked]);

  const current =
    plan !== null &&
    (locked || (plan.items === selected && plan.signer === signer && plan.version === version));
  const batches = current ? plan.batches : null;
  const returned = lamports(landed.reduce((sum, item) => sum + item.lamports, 0n));
  const next = run.status === "signing" || run.status === "stopped" ? run.index : landed.length;

  async function sign(from: number, pending: Signature | null) {
    if (!signer || !batches || busy) return;
    const id = ++runId.current;
    setBusy(true);
    try {
      let index = from;
      const first = batches[index];
      if (pending && first && (await landedOk(pending).catch(() => false))) {
        if (runId.current !== id) return;
        setLanded((list) => [...list, { signature: pending, lamports: first.lamports }]);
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
        setLanded((list) => [...list, item]);
      }
      if (runId.current === id) setRun({ status: "done" });
    } finally {
      setBusy(false);
    }
  }

  return {
    connected: !!connected,
    canSign: signer !== null,
    version,
    batches,
    failed: current && plan.batches === null,
    run,
    landed,
    returned,
    started,
    locked,
    next,
    busy,
    excluded,
    lowBalance: balance !== null && balance < MIN_FEE_BALANCE,
    sign: () => void sign(next, run.status === "stopped" ? run.sent : null),
    toggle: (account: Address) => {
      if (locked) return;
      setRun({ status: "idle" });
      setExcluded((existing) => {
        const updated = new Set(existing);
        if (updated.has(account)) updated.delete(account);
        else updated.add(account);
        return updated;
      });
    },
    split: () => {
      setCompact(true);
      setRun({ status: "idle" });
    },
  };
}

export type Signing = ReturnType<typeof useSigning>;
