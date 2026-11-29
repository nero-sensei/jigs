import { type Lamports, lamports } from "@solana/kit";
import { useEffect, useRef, useState } from "react";

export function useCountUp(target: bigint): Lamports {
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
