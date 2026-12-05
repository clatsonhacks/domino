"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/cn";
import { fmtPp } from "@/lib/format";
import { spring } from "@/lib/motion";
import { Triangle } from "./Glyphs";

/** +22pp with a direction glyph. Tinted by direction, never by goodness. */
export function DeltaChip({ deltaPp, className, onInk = false }: { deltaPp: number; className?: string; onInk?: boolean }) {
  const up = deltaPp > 0;
  const label = fmtPp(deltaPp);
  if (label === "0pp") return null;
  return (
    <motion.span
      initial={{ scale: 0.8, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      exit={{ scale: 0.8, opacity: 0 }}
      transition={spring.settle}
      className={cn(
        "inline-flex items-center gap-1 rounded-[2px] px-1.5 py-[1px] data-sm font-medium",
        onInk
          ? up
            ? "bg-yes-900 text-yes-400"
            : "bg-no-900 text-no-400"
          : up
            ? "bg-[#0e332b] text-yes-400"
            : "bg-[#3a1712] text-no-400",
        className,
      )}
    >
      <Triangle dir={up ? "up" : "down"} size={7} />
      {label}
    </motion.span>
  );
}
