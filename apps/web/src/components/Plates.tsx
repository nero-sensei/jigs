import { findEventAccounts, isUnlocked } from "@jigs/cctp";
import { findReclaims } from "@jigs/rent";
import { type Address, type Lamports, lamports } from "@solana/kit";
import { useEffect, useState } from "preact/hooks";
import { accounts, short, sol, usd } from "../format.ts";
import { rpc } from "../rpc.ts";
import "./rack.css";

interface Found {
  total: Lamports;
  count: number;
}

type Result = Found | "checking" | "failed";

type JigId = "rent" | "cctp" | "squads";

const found = (items: { lamports: Lamports }[]): Found => ({
  total: lamports(items.reduce((sum, item) => sum + item.lamports, 0n)),
  count: items.length,
});

const JIGS: {
  id: JigId;
  no: string;
  title: string;
  text: string;
  path: string;
  check?: (wallet: Address) => Promise<Found>;
}[] = [
  {
    id: "rent",
    no: "J-01",
    title: "Rent",
    text: "Close empty token accounts and pull the extra rent out of the ones you keep.",
    path: "/rent/",
    check: async (wallet) => found((await findReclaims(rpc, wallet)).reclaims),
  },
  {
    id: "cctp",
    no: "J-02",
    title: "CCTP",
    text: "Get back the SOL that Circle's USDC bridge locks on Solana every time you send.",
    path: "/cctp/",
    check: async (wallet) =>
      found((await findEventAccounts(rpc, wallet)).filter((event) => isUnlocked(event))),
  },
  {
    id: "squads",
    no: "J-03",
    title: "Squads",
    text: "Lend from your Squad vault on Kamino. Approve and execute in Squads.",
    path: "/squads/",
  },
];

export function useChecks(
  wallet: Address | null,
  except: JigId | null,
  attempt: number,
): ReadonlyMap<JigId, Result> {
  const [results, setResults] = useState<ReadonlyMap<JigId, Result>>(new Map());
  useEffect(() => {
    let live = true;
    const settle = (id: JigId, result: Result) => {
      if (live) setResults((existing) => new Map(existing).set(id, result));
    };
    const checks = JIGS.flatMap(({ id, check }) => (id !== except && check ? [{ id, check }] : []));
    setResults(new Map(wallet ? checks.map(({ id }) => [id, "checking"]) : []));
    if (wallet)
      for (const { id, check } of checks)
        void check(wallet).then(
          (result) => settle(id, result),
          () => settle(id, "failed"),
        );
    return () => {
      live = false;
    };
  }, [wallet, except, attempt]);
  return results;
}

function FoundLine({ result, price }: { result: Result | undefined; price: bigint | null }) {
  if (result === undefined) return null;
  if (result === "checking") return <div className="found pending mono">checking…</div>;
  if (result === "failed") return <div className="found none mono">could not check</div>;
  return result.count > 0 ? (
    <div className="found">
      <div>
        <b className="mono">{sol(result.total)} SOL</b>
        {price !== null && <small className="mono">≈ {usd(result.total, price)}</small>}
      </div>
      <span className="mono">{accounts(result.count)} →</span>
    </div>
  ) : (
    <div className="found none mono">nothing to reclaim</div>
  );
}

export function Plates({
  results,
  wallet,
  except,
  price,
}: {
  results: ReadonlyMap<JigId, Result>;
  wallet: Address | null;
  except: JigId | null;
  price: bigint | null;
}) {
  return (
    <section className="rack">
      {JIGS.filter((jig) => jig.id !== except && (except === null || jig.check)).map((jig) => (
        <a
          key={jig.id}
          className="plate"
          href={wallet && jig.check ? `${jig.path}?wallet=${wallet}` : jig.path}
          aria-labelledby={`${jig.id}-title`}
        >
          <div className="no mono">
            <span>{jig.no}</span>
          </div>
          <h2 className="wide" id={`${jig.id}-title`}>
            {jig.title}
          </h2>
          <p>{jig.text}</p>
          {jig.check && (
            <div aria-live="polite">
              <FoundLine result={results.get(jig.id)} price={price} />
            </div>
          )}
        </a>
      ))}
    </section>
  );
}

export function OtherJigs({
  wallet,
  except,
  price,
}: {
  wallet: Address;
  except: JigId;
  price: bigint | null;
}) {
  const results = useChecks(wallet, except, 0);
  return (
    <div className="others">
      <p className="hint mono">the other jigs, checked for {short(wallet)}</p>
      <Plates results={results} wallet={wallet} except={except} price={price} />
    </div>
  );
}
