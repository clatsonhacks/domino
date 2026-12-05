import { cn } from "@/lib/cn";

const TONE = {
  live: "bg-amber-400 animate-breathe",
  ok: "bg-yes-400",
  warn: "bg-amber-400",
  down: "bg-no-400",
  idle: "bg-fg-500",
} as const;

export function LiveDot({ tone, className }: { tone: keyof typeof TONE; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-1.5 shrink-0 rounded-full", TONE[tone], className)} />;
}
