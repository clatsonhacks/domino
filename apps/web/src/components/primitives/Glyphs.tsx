import { cn } from "@/lib/cn";

export function Triangle({ dir, size = 8, className }: { dir: "up" | "down"; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" aria-hidden className={cn("shrink-0", className)}>
      {dir === "up" ? <path d="M4 1 L7.5 7 H0.5 Z" fill="currentColor" /> : <path d="M4 7 L7.5 1 H0.5 Z" fill="currentColor" />}
    </svg>
  );
}

/** ℏ glyph for Hedera chips. */
export function HbarGlyph({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("font-display text-[1.05em] leading-none", className)}>
      ℏ
    </span>
  );
}

export function Check({ size = 12, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden className={cn("shrink-0", className)}>
      <path d="M2 6.5 L4.8 9 L10 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" />
    </svg>
  );
}

export function Cross({ size = 12, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden className={cn("shrink-0", className)}>
      <path d="M3 3 L9 9 M9 3 L3 9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" />
    </svg>
  );
}

export function Lock({ size = 12, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden className={cn("shrink-0", className)}>
      <rect x="2.5" y="5.5" width="7" height="5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M4 5.5 V4 a2 2 0 0 1 4 0 V5.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

export function Diamond({ size = 7, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" aria-hidden className={cn("shrink-0", className)}>
      <path d="M4 0.8 L7.2 4 L4 7.2 L0.8 4 Z" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export function ArrowUpRight({ size = 10, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden className={cn("shrink-0", className)}>
      <path d="M3 7 L7 3 M3.5 3 H7 V6.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

/** The Domino wordmark glyph: two stacked bone squares with pips. */
export function DominoMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size / 2 + 2} height={size} viewBox="0 0 10 18" aria-hidden>
      <rect x="0.5" y="0.5" width="9" height="17" rx="1.6" fill="var(--color-bone-200)" />
      <line x1="1.5" x2="8.5" y1="9" y2="9" stroke="var(--color-pip)" strokeWidth="0.8" />
      <circle cx="5" cy="4.6" r="1.25" fill="var(--color-pip)" />
      <circle cx="3" cy="12" r="1.05" fill="var(--color-pip)" />
      <circle cx="7" cy="15" r="1.05" fill="var(--color-pip)" />
    </svg>
  );
}
