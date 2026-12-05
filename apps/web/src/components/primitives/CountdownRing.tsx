"use client";

import { useEffect, useRef } from "react";
import { fmtCountdown } from "@/lib/format";
import { cn } from "@/lib/cn";

/**
 * SVG arc that depletes clockwise from `from` to `until`. Amber while running, yes-400 at zero.
 * Driven by the caller's `now` (1s tick) so many rings share one clock.
 */
export function CountdownRing({
  until,
  from,
  now,
  size = 36,
  label,
  doneLabel = "READY",
}: {
  until: number;
  from: number;
  now: number;
  size?: 28 | 36 | 48;
  label?: string;
  doneLabel?: string;
}) {
  const total = Math.max(1, until - from);
  const left = Math.max(0, until - now);
  const frac = now === 0 ? 1 : left / total;
  const done = now !== 0 && left <= 0;
  const r = size / 2 - 2;
  const c = 2 * Math.PI * r;
  const announced = useRef(false);
  useEffect(() => {
    if (!done) announced.current = false;
  }, [done]);
  return (
    <span className="inline-flex items-center gap-2">
      <span className="relative inline-grid place-items-center" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="-rotate-90">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-line-700)" strokeWidth={2} />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={done ? "var(--color-yes-400)" : "var(--color-amber-400)"}
            strokeWidth={2}
            strokeDasharray={c}
            strokeDashoffset={done ? 0 : c * (1 - frac)}
            style={{ transition: "stroke-dashoffset 1s linear" }}
          />
        </svg>
        <span className={cn("absolute micro", done ? "text-yes-400" : "text-fg-100", size < 36 && "text-[8px]")}>
          {done ? "✓" : size >= 36 ? fmtCountdown(left).replace(/^00:/, "") : Math.ceil(left / 60000) + "m"}
        </span>
      </span>
      {label !== undefined && (
        <span className={cn("slug", done ? "text-yes-400" : "text-amber-400")} aria-live="polite">
          {done ? doneLabel : label}
        </span>
      )}
    </span>
  );
}
