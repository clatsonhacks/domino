"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { Diamond } from "./Glyphs";
import { Tip } from "./Tooltip";

export interface BarTick {
  id: string;
  hue: string;
  value: number;
  label?: string;
  dim?: boolean;
}

/**
 * Probability track: fill = consensus value, hollow diamond = baseline, 1px ticks = agents,
 * ghost line = the previous value (fades). Taken lanes get an amber outline; dimmed lanes drop to 25%.
 */
export function ProbabilityBar({
  value,
  previous,
  baseline,
  ticks,
  tone = "neutral",
  size = "md",
  onTick,
}: {
  value: number | undefined;
  previous?: number;
  baseline?: number;
  ticks?: BarTick[];
  tone?: "neutral" | "taken" | "dimmed";
  size?: "sm" | "md" | "lg";
  onTick?(id: string): void;
}) {
  const h = size === "lg" ? 10 : size === "md" ? 6 : 4;
  const pct = (v: number) => `${Math.max(0, Math.min(1, v)) * 100}%`;
  return (
    <div className={cn("relative w-full transition-opacity duration-200", tone === "dimmed" && "opacity-25")} style={{ height: h + 10 }}>
      <div
        className={cn("absolute inset-x-0 rounded-[2px] bg-ink-750", tone === "taken" && "outline outline-1 outline-amber-400")}
        style={{ top: 5, height: h }}
      >
        {value !== undefined && (
          <motion.div
            className={cn("absolute inset-y-0 left-0 rounded-[2px]", tone === "taken" ? "bg-bone-100" : "bg-bone-200")}
            initial={false}
            animate={{ width: pct(value) }}
            transition={spring.settle}
          />
        )}
      </div>
      {previous !== undefined && value !== undefined && Math.abs(previous - value) > 0.005 && (
        <motion.span
          aria-hidden
          className="absolute w-px bg-fg-300"
          style={{ left: pct(previous), top: 2, height: h + 6 }}
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 4, ease: "easeIn" }}
        />
      )}
      {ticks?.map((t) => (
        <Tip key={t.id} content={t.label ?? `${t.id}: ${t.value.toFixed(2)}`}>
          <button
            type="button"
            aria-label={t.label ?? `${t.id} ${t.value.toFixed(2)}`}
            onClick={onTick ? () => onTick(t.id) : undefined}
            className={cn("absolute -translate-x-1/2 cursor-pointer px-[3px]", t.dim && "opacity-30")}
            style={{ left: pct(t.value), top: 0, height: h + 10 }}
          >
            <span className="block h-full w-px" style={{ background: t.hue }} />
          </button>
        </Tip>
      ))}
      {baseline !== undefined && (
        <span aria-hidden className="absolute -translate-x-1/2 text-fg-300" style={{ left: pct(baseline), top: 5 + h / 2 - 3.5, lineHeight: 0 }}>
          <Diamond size={7} />
        </span>
      )}
    </div>
  );
}
