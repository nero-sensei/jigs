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
import { useEffect, useRef, useState } from "react";
import { rpc } from "../rpc.ts";
import { RPC_URL, walletClient } from "../wallet.ts";
import { type Batch, type Item, type Version, planBatches } from "./batches.ts";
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

async function landedOk(sent: Signature): Promise<boolean> {
  const { value } = await rpc.getSignatureStatuses([sent]).send();
  const status = value[0];
  return !!status && status.err === null && status.confirmationStatus !== "processed";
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
  const [compact, setCompact] = useState(() => localStorage.getItem("compact") === "1");
  const version: Version =
    compact || connected?.supportedTransactionVersions.has(1) === false ? 0 : 1;

  const [plan, setPlan] = useState<Plan | null>(null);
  const [run, setRun] = useState<Run>({ status: "idle" });
  const [landed, setLanded] = useState<Landed[]>([]);
  const [busy, setBusy] = useState(false);
  const runId = useRef(0);

  useEffect(() => {
    runId.current += 1;
  }, [signer]);

  useEffect(() => {
    runId.current += 1;
    setRun({ status: "idle" });
    setLanded([]);
  }, [owner, resetKey]);

  useEffect(() => {
    let live = true;
    async function prepare(wallet: Address) {
      let batches: Batch<Message>[] | null = [];
      try {
        if (items.length > 0)
          batches = await planBatches(
            items,
            signer ?? createNoopSigner(wallet),
            version,
            maxPerTransaction,
          );
      } catch {
        batches = null;
      }
      if (live) setPlan({ items, signer, version, batches });
    }
    if (owner) void prepare(owner);
    return () => {
      live = false;
    };
  }, [items, signer, owner, version, maxPerTransaction]);

  const current = plan?.items === items && plan.signer === signer && plan.version === version;
  const batches = current ? plan.batches : null;
  const returned = lamports(landed.reduce((sum, item) => sum + item.lamports, 0n));
  const started = landed.length > 0;
  const locked =
    run.status === "signing" || started || (run.status === "stopped" && run.sent !== null);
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
    signer,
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
    lowBalance: balance !== null && balance < MIN_FEE_BALANCE,
    sign: () => void sign(next, run.status === "stopped" ? run.sent : null),
    unstop: () => setRun({ status: "idle" }),
    split: () => {
      localStorage.setItem("compact", "1");
      setCompact(true);
    },
  };
}

export type Signing = ReturnType<typeof useSigning>;
