/** Motion tokens (design-spec §3.5). Keep every non-hero transition under 240ms. */
export const ease = {
  outExpo: [0.16, 1, 0.3, 1],
  standard: [0.2, 0, 0, 1],
  inOut: [0.65, 0, 0.35, 1],
} as const;

export const dur = { instant: 0.08, fast: 0.14, base: 0.22, slow: 0.42 } as const;

export const spring = {
  topple: { type: "spring", stiffness: 220, damping: 16, mass: 1.15 },
  settle: { type: "spring", stiffness: 380, damping: 30 },
  number: { type: "spring", stiffness: 140, damping: 22 },
} as const;

/** The Topple timeline (ms). */
export const topple = {
  anticipateMs: 180,
  fallMs: 650,
  strikeMs: 260,
  hopMs: 520,
  staggerMs: 140,
  chipHoldMs: 2600,
  ghostMs: 4000,
} as const;

export const reveal = { stagger: 0.04, y: 8, blur: 6 } as const;
