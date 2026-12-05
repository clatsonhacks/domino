import { cn } from "@/lib/cn";
import type { ReactNode } from "react";

export type Tone = "yes" | "no" | "amber" | "review" | "void" | "neutral" | "base" | "bone";

const FILLED: Record<Tone, string> = {
  yes: "bg-yes-400 text-ink-900 border-yes-400",
  no: "bg-no-400 text-ink-900 border-no-400",
  amber: "bg-amber-400 text-ink-900 border-amber-400",
  review: "bg-review-400 text-ink-900 border-review-400",
  void: "bg-void-400 text-ink-900 border-void-400",
  neutral: "bg-ink-750 text-fg-300 border-line-600",
  base: "bg-base text-ink-900 border-base",
  bone: "bg-bone-200 text-ink-900 border-bone-200",
};
const OUTLINED: Record<Tone, string> = {
  yes: "text-yes-400 border-yes-400/50",
  no: "text-no-400 border-no-400/50",
  amber: "text-amber-400 border-amber-400/50",
  review: "text-review-400 border-review-400/50",
  void: "text-fg-300 border-line-600",
  neutral: "text-fg-300 border-line-600",
  base: "text-base border-base/50",
  bone: "text-bone-200 border-bone-400/50",
};

/** Uppercase slug tag, 18px high. Filled for terminal states, outlined for in-flight. */
export function StatusTag({ tone, filled = false, children, className, icon }: { tone: Tone; filled?: boolean; children: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-[18px] shrink-0 items-center gap-1 whitespace-nowrap rounded-[2px] border px-1.5 slug",
        filled ? FILLED[tone] : OUTLINED[tone],
        className,
      )}
    >
      {icon}
      {children}
    </span>
  );
}
