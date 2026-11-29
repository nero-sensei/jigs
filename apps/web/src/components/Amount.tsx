import { type Lamports, lamports } from "@solana/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { sol, usd } from "../format.ts";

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

export default function Amount({
  total,
  returned,
  started,
  price,
  caption,
}: {
  total: Lamports;
  returned: Lamports;
  started: boolean;
  price: bigint | null;
  caption: string;
}) {
  const counted = useCountUp(returned);
  const shown = started ? counted : total;
  return (
    <>
      <div className="dim mono">
        <i />
        <span>{started ? "came back to your wallet" : "comes back to your wallet"}</span>
        <i />
      </div>
      <div className="amount">
        {sol(shown)}
        <small className="mono">SOL</small>
      </div>
      {price !== null && <p className="usd mono">≈ {usd(shown, price)}</p>}
      <p className="caption mono">{started ? `of ${sol(total)} SOL` : caption}</p>
    </>
  );
}
