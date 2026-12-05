# Domino: frontend design spec

Status: ready to build. Audience: the frontend engineer implementing `apps/web`.
Stack: Next.js 15 (App Router) + TypeScript + Tailwind CSS v4 + `motion` (framer-motion) + **custom SVG/HTML graph using d3-hierarchy and d3-shape** + **visx** charts.
Research and citations: `docs/design-research.md`.

---

## 0. TL;DR

**Direction: "Wire & Bone".** A wire-service terminal (Bloomberg amber, tickers, dense monospace tables, HCS sequence numbers everywhere) combined with an editorial broadsheet (large serif headlines, generous margins, numbers set like newspaper figures). The one material in the product is the **domino tile**: a bone-white tile with ink pips on a tinted near-black page. Each chain node *is* a domino.

**Signature moment: "The Topple."** When an upstream node resolves from a Pyth print, its tile falls (YES) or locks with a strike (NO). An amber pulse runs down the transmission rail, and every downstream probability rolls to its new value like an odometer, with a `+22pp` delta chip. The trading desk then visibly re-decides. A **Replay scrubber** rebuilds any chain's state from HCS message 1 to N, so judges can drag through the whole lifecycle.

**Proof is part of the design.** Every number that came from consensus carries its proof inline: an HCS `#seq` chip, a hash, or a HashScan / BaseScan link. Judges should never have to ask "is this real?"

---

## 1. Research → design principles

| # | Principle | Taken from | How Domino applies it |
|---|---|---|---|
| P1 | **One typographic voice per job.** Serif for meaning, mono for data, sans for controls. | Pyth Terminal (Suisse Works serif + Suisse Int'l on near-black); Nof1 (Signifier serif); Alpha Arena (IBM Plex Mono everywhere) | Newsreader (display serif), IBM Plex Mono (all numbers, hashes, tickers), Geist (UI chrome). |
| P2 | **Tinted blacks and one accent.** | Hyperliquid `#0D171C` + teal only; Linear `#08090A` | Ink scale slightly cool (`#0B0C0E`). One accent, **signal amber**, used only for "live / in flight / waiting". |
| P3 | **Numbers change in place.** | Hyperliquid (title bar shows price), Alpha Arena ticker odometers | `NumberRoll` odometer on every live probability and price. The document title shows the current chain state. |
| P4 | **One dominant number with its delta beside it.** | Metaculus gauge "89% chance / ↑ 8% today" | Every node and link shows a large probability and a pp delta chip with a ghost marker for the previous value. |
| P5 | **Make agent reasoning visible and attributable.** | Alpha Arena MODELCHAT feed; Dossier (Hedera Apex) attests each step on HCS | Desk decision feed with reasoning cards. Rationale appears on reveal. Each card carries an HCS seq chip. |
| P6 | **Proof inline, not behind a button.** | Dossier, Hubble Trading Arena (ERC-8004 reputations), DIVE (truth verification) | `HcsChip`, `HashChip`, `TxLink` sit next to the data they prove. There is a "Verify" drawer that recomputes commit hashes in the browser. |
| P7 | **Motion is finish, not spectacle,** except for one hero moment. | Linear staggered blur-in; Alpha Arena's calm UI | All motion stays under 240ms apart from The Topple (about 1.4s, once per resolution). |
| P8 | **Systematic scales.** | Vercel Geist 10-step scales | Tokens below are scales with semantic aliases. No raw hex in components. |
| P9 | **Real density.** | Hyperliquid, Bloomberg | 32px table rows, 12–13px mono data, 1px hairlines, no card shadows. |

---

## 2. Visual direction: "Wire & Bone"

- **Page:** an ink-black newsroom at night. A faint 1px grid (32px) appears only behind hero visualisations. A film-grain overlay at 3.5% opacity covers the whole app to soften the flat black.
- **Material:** the domino tile, bone `#E8E1CF` with ink pips and a thin "spinner" bar across the middle. It is the only light, physical object on screen, so the eye always goes to the chain.
- **Headlines:** Newsreader, optical size 72, weight 400, tight tracking, sentence case, occasionally italic for emphasis ("Every link, *graded*.").
- **Data:** IBM Plex Mono with tabular figures. Labels in uppercase mono at 10.5–11px with 0.08em tracking, like a wire-service slug (`FOMC-2026-12 · NODE 2/4 · US2Y→DXY`).
- **Colour roles:**
  - Amber: something is in flight (an open window, a timelock, a propagation pulse).
  - Teal-mint: happened, allowed, positive skill.
  - Coral: did not happen, rejected, negative skill.
  - Blue: needs human or resolver review.
  - Gray hatch: invalid / void.
- **Chain explorer colours:** Hedera chips are neutral bone with the `ℏ` glyph. Base chips use Base blue `#5B8CFF`. **No purple anywhere.**

---

## 3. Design tokens

### 3.1 Tailwind v4 theme (`apps/web/app/globals.css`)

```css
@import "tailwindcss";

@theme {
  /* Ink: backgrounds and surfaces */
  --color-ink-950: #07080A;   /* letterbox / behind modals */
  --color-ink-900: #0B0C0E;   /* app background */
  --color-ink-850: #101216;   /* surface-1: panels, cards */
  --color-ink-800: #15181D;   /* surface-2: hover, raised rows */
  --color-ink-750: #1B1F25;   /* surface-3: inputs, selected */
  --color-line-700: #23272E;  /* hairline */
  --color-line-600: #2E333B;  /* strong divider, focus-adjacent */

  /* Foreground */
  --color-fg-100: #EDE9DF;    /* primary text (warm bone-white) 16.1:1 */
  --color-fg-300: #B4B8BF;    /* secondary 9.8:1 */
  --color-fg-400: #8B9099;    /* muted labels 6.1:1 (AA body) */
  --color-fg-500: #5D636C;    /* disabled/axis/decoration only 3.2:1 */

  /* Bone: the domino material */
  --color-bone-100: #F3EEE2;
  --color-bone-200: #E8E1CF;  /* tile face */
  --color-bone-400: #BDB6A4;  /* tile edge / bevel */
  --color-bone-600: #7D776A;  /* scheduled tile face (dim) */
  --color-pip: #0B0C0E;

  /* Signal (single accent) */
  --color-amber-300: #FFC95C;
  --color-amber-400: #FFB224; /* live / pending / timelock / propagation */
  --color-amber-900: #3A2A08; /* amber tint bg */

  /* Semantic outcomes */
  --color-yes-400: #36D6B0;   /* happened / allowed / +skill */
  --color-yes-900: #0E332B;
  --color-no-400: #FF6B57;    /* did not happen / rejected / -skill */
  --color-no-900: #3A1712;
  --color-review-400: #6EA8FE;/* needs review (judgment nodes, resolver disagreement) */
  --color-review-900: #13243D;
  --color-void-400: #8B9099;  /* invalid (stale / wide-confidence print) */

  /* Chains */
  --color-hedera: #E8E1CF;    /* neutral bone + ℏ glyph */
  --color-base: #5B8CFF;

  /* Diverging skill scale (heatmaps), -  → 0 → + */
  --color-skill-n4: #FF6B57;
  --color-skill-n3: #D85A4A;
  --color-skill-n2: #9C4439;
  --color-skill-n1: #55302B;
  --color-skill-0:  #1B1F25;
  --color-skill-p1: #1F4A40;
  --color-skill-p2: #23806A;
  --color-skill-p3: #2DB394;
  --color-skill-p4: #36D6B0;

  /* Type */
  --font-display: var(--font-newsreader), ui-serif, Georgia, serif;
  --font-sans: var(--font-geist), ui-sans-serif, system-ui, sans-serif;
  --font-mono: var(--font-plex-mono), ui-monospace, "SF Mono", monospace;

  /* Radii: tight, print-like */
  --radius-xs: 2px;   /* chips, bars */
  --radius-sm: 4px;   /* buttons, inputs */
  --radius-md: 6px;   /* panels, cards */
  --radius-tile: 10px;/* domino tile */
  --radius-pill: 999px;

  /* Motion */
  --ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1);
  --ease-standard: cubic-bezier(0.2, 0, 0, 1);
  --ease-in-out: cubic-bezier(0.65, 0, 0.35, 1);
  --duration-instant: 80ms;
  --duration-fast: 140ms;
  --duration-base: 220ms;
  --duration-slow: 420ms;
}

/* The display font fills var(--font-display) above. The fonts are loaded with
   next/font in app/layout.tsx. If Tailwind does not resolve the next/font variables
   from @theme, move the three --font-* lines into an `@theme inline { … }` block. */
```

Fonts (`app/layout.tsx`, all from `next/font/google`):

```ts
import { Newsreader, Geist, IBM_Plex_Mono } from "next/font/google";
const newsreader = Newsreader({ subsets: ["latin"], axes: ["opsz"], style: ["normal", "italic"], variable: "--font-newsreader", display: "swap" });
const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex-mono", display: "swap" });
```

### 3.2 Type scale

| Token | Font | Size / line height | Weight | Tracking | Use |
|---|---|---|---|---|---|
| `display-xl` | Newsreader opsz 72 | 72/72 (clamp 44→72) | 400 | -0.025em | Landing headline |
| `display-lg` | Newsreader | 48/52 | 400 | -0.02em | Page titles (`/chains/[id]` title) |
| `display-md` | Newsreader | 32/36 | 400 | -0.015em | Section heads, big stat numbers (vault balance) |
| `prob-xl` | Newsreader, lining tabular figures | 44/44 | 500 | -0.02em | Probability on a domino tile |
| `title` | Geist | 15/20 | 560 | -0.005em | Card titles, agent names |
| `body` | Geist | 14/21 | 400 | 0 | Prose, rationale |
| `body-sm` | Geist | 13/19 | 400 | 0 | Secondary prose |
| `data` | Plex Mono | 13/18 | 400 | 0 | Table cells, prices |
| `data-sm` | Plex Mono | 12/16 | 400 | 0 | Dense tables, timeline |
| `slug` | Plex Mono UPPERCASE | 10.5/14 | 500 | 0.08em | Labels, column headers, nav, chips |
| `micro` | Plex Mono | 10/12 | 400 | 0.04em | Axis ticks, footnotes |

Rules:
- All numbers use `font-variant-numeric: tabular-nums lining-nums`.
- Probabilities show as `63%` on tiles, `0.63` in tables, and deltas as `+22pp`. Log scores use 3 decimals (`-0.462`). Skill uses a sign and 3 decimals (`+0.118`).
- Hashes display as `9f3a…c21e` (first 4 + last 4) in mono. The full value goes in the tooltip and is copied on click.

### 3.3 Spacing, grid, layout
- 4px base unit. Spacing steps are 4, 8, 12, 16, 20, 24, 32, 40, 56, 80, 120.
- App content max width 1440px with 32px side padding on desktop (20px on tablet, 16px on mobile). 12-column grid, 24px gutter.
- Panels use 1px `line-700` borders on `ink-850` with radius `md`. **No drop shadows on panels.** Separate areas with hairlines and spacing.
- Table rows are 32px (dense) or 40px (comfortable on the leaderboard). Headers are `slug` in `fg-400` with a bottom hairline.

### 3.4 Elevation, glows, textures

| Token | Value | Use |
|---|---|---|
| `shadow-tile` | `0 1px 0 #FFFFFF14 inset, 0 -2px 0 #00000033 inset, 0 12px 24px -12px #000000CC, 0 2px 0 var(--color-bone-400)` | Domino tile: bevel plus a contact shadow. The only "physical" shadow in the app. |
| `glow-amber` | `0 0 0 1px #FFB22466, 0 0 24px -4px #FFB22488` | Live tile, propagation head, pending countdown |
| `glow-yes` | `0 0 0 1px #36D6B055, 0 0 20px -6px #36D6B077` | Resolved-YES tile edge, flash on an allowed payout |
| `glow-no` | `0 0 0 1px #FF6B5755, 0 0 20px -6px #FF6B5777` | Rejected payout flash |
| `ring-focus` | `0 0 0 2px var(--color-ink-900), 0 0 0 4px var(--color-amber-400)` | Keyboard focus, everywhere |
| `bg-grid` | `linear-gradient(#FFFFFF08 1px, transparent 1px), linear-gradient(90deg, #FFFFFF08 1px, transparent 1px)`, size 32px, masked with a radial gradient that fades to 0 at 70% | Behind the hero chain and the `/chains/[id]` stage |
| `bg-grain` | Fixed full-screen `::after` with an SVG `feTurbulence` (baseFrequency 0.8, numOctaves 2) at `opacity: .035`, `mix-blend-mode: overlay`, `pointer-events: none` | Whole app |
| `hatch-void` | `repeating-linear-gradient(135deg, #8B909926 0 4px, transparent 4px 8px)` | Invalid nodes, ungradable links |
| `scanline-live` | 1px amber line moving vertically across a panel once (600ms) when it receives a new message | HCS timeline and desk panel on update |

### 3.5 Motion tokens (`lib/motion.ts`)

```ts
export const ease = { outExpo: [0.16, 1, 0.3, 1], standard: [0.2, 0, 0, 1], inOut: [0.65, 0, 0.35, 1] } as const;
export const dur = { instant: 0.08, fast: 0.14, base: 0.22, slow: 0.42 } as const;
export const spring = {
  topple: { type: "spring", stiffness: 220, damping: 16, mass: 1.15 },   // tile fall, slight overshoot
  settle: { type: "spring", stiffness: 380, damping: 30 },               // layout shifts, chips
  number: { type: "spring", stiffness: 140, damping: 22 },               // odometer digits
} as const;
export const propagation = { hopMs: 520, staggerMs: 140, chipHoldMs: 2600 } as const;
export const reveal = { stagger: 0.04, y: 8, blur: 6 } as const;         // Linear-style entry
```

- Page entry: children fade from opacity 0, y 8px, blur 6px to rest with a 40ms stagger, `outExpo`, 420ms. **Once per route only**, never on data refresh.
- Hover: background step plus a 1px border step at 140ms. No scale-on-hover for cards. Domino tiles lift 2px with the shadow deepening.
- Data update: a number rolls (spring.number) and the cell flashes a background tint (`amber-900` → transparent over 900ms).
- `prefers-reduced-motion: reduce`: see §11.

---

## 4. Stack decisions

| Concern | Choice | Why |
|---|---|---|
| Framework | Next.js 15 App Router, RSC for shells and snapshots, client components for live parts | Server-rendered first paint of the chain state is good for screenshots and video |
| Styling | Tailwind v4 with `@theme` tokens. `clsx` + `tailwind-merge` via a `cn()` helper | Tokens in one place, no runtime CSS-in-JS |
| Primitives | **Radix UI primitives** (Tooltip, Popover, Dialog, Tabs, ToggleGroup, ScrollArea) styled from scratch | Accessible behaviour without the shadcn default look (see §13) |
| Motion | `motion` (`import { motion, AnimatePresence, useSpring } from "motion/react"`) | Springs, layout animations, SVG path animation |
| **Graph (domino chain)** | **Custom: HTML tiles absolutely positioned over an SVG rail layer. Layout from `d3-hierarchy` (`tree()`), edges from `d3-shape` (`linkHorizontal`).** Not React Flow. | (1) Chains are small trees (2–8 nodes) with a fixed left-to-right order by time window, so we need no pan/zoom, dragging, handles or minimap. (2) The signature animation (tile rotating about its bottom corner, a pulse moving along a rail, lanes switching) needs full control of every element. React Flow node wrappers and edge paths get in the way. (3) React Flow's default look (dotted canvas, rounded handles) reads as an "n8n workflow builder", the generic look we want to avoid. (4) It saves about 60kB gzip. d3-hierarchy still handles branching chains correctly. |
| Charts | **visx** (`@visx/scale`, `@visx/shape`, `@visx/axis`, `@visx/group`, `@visx/heatmap`, `@visx/tooltip`, `@visx/gradient`) | Low-level SVG primitives that can be styled to the token system. Recharts and Tremor give the default dashboard look. |
| Data | TanStack Query v5 for snapshots plus one **SSE stream** (`/api/stream`) that patches the query cache | Simple live updates. No websockets infrastructure. |
| Client state | `zustand`, only for the replay scrubber position and UI prefs (`consensusSource`, `density`) | Small store |
| Hashing in browser | `crypto.subtle.digest("SHA-256")` over `canonicalJson` (import the pure function from `@domino/core`, which has no Node deps) | The Verify drawer recomputes `commitHash` client-side. `commit.ts` uses `node:crypto`, so add a browser twin `commitHashBrowser()` in `apps/web/lib/verify.ts` with the same canonical bytes. |
| Icons | `lucide-react`, stroke 1.5, size 14/16, plus custom SVG glyphs for domino, ℏ and pips | No emoji anywhere |

Folder layout:

```
apps/web/
  app/
    layout.tsx  globals.css  page.tsx                    # /
    chains/page.tsx  chains/[id]/page.tsx  chains/[id]/loading.tsx
    agents/page.tsx  agents/[id]/page.tsx
    leaderboard/page.tsx  treasury/page.tsx  trades/page.tsx
    api/chains/route.ts  api/chains/[id]/route.ts  api/chains/[id]/records/route.ts
    api/agents/route.ts  api/agents/[id]/route.ts  api/leaderboard/route.ts
    api/treasury/route.ts  api/trades/route.ts  api/prices/route.ts  api/stream/route.ts
  components/
    shell/  chain/  agent/  charts/  treasury/  trades/  proof/  primitives/
  lib/
    motion.ts  format.ts  explorers.ts  verify.ts  derive.ts  avatar.ts  stream.ts  store.ts
  fixtures/                                              # recorded topic records for replay/demo
```

---

## 5. App shell (all routes)

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ [▣▣] DOMINO   CHAINS  AGENTS  LEADERBOARD  TRADES  TREASURY      ℏ TESTNET ● #1,284   BASE ● │ 44px TopBar
│                                                                       14:02:51 UTC   [⌘K]    │
├──────────────────────────────────────────────────────────────────────────────────────────────┤
│ US2Y 4.182 ▲0.031 │ DXY 104.37 ▲0.12% │ BTC 97,412 ▼0.84% │ HBAR 0.2841 ▼1.21% │ XAU 2,644 ▲ │ 28px TickerTape
├──────────────────────────────────────────────────────────────────────────────────────────────┤
│                                     page content                                             │
├──────────────────────────────────────────────────────────────────────────────────────────────┤
│ PROOF  topic 0.0.5012345 ↗ · 1,284 msgs · 6 agents (HCS-14) · vault 0x7a…91 ↗ · build 3f2c1a │ 36px ProofFooter
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **TopBar.** The wordmark is a custom glyph (two stacked bone squares with pips, 18px) followed by "DOMINO" in Plex Mono 600 with 0.12em tracking. Nav items use `slug` style. The active item is `fg-100` with a 2px amber underline 6px below the baseline. Inactive items are `fg-400`.
- **NetworkPill.** Shows `ℏ TESTNET`, a status dot and the last seen HCS sequence (a `NumberRoll`). The dot is yes-400 if the mirror poll is under 10s old, amber if 10–60s, and no-400 if older. Tooltip: mirror URL and last poll time. A second pill shows `BASE SEPOLIA` and the block number.
- **UtcClock.** Mono, ticks every second, no animation.
- **TickerTape.** Pyth prices for the feeds in `PYTH_FEEDS`. It is a static row that **does not scroll**: it fits 5 feeds, and on narrow screens it scrolls horizontally on user swipe only. Each item shows the symbol (`fg-400`), price (NumberRoll) and change (yes/no colour with a ▲/▼ SVG triangle). When a symbol belongs to a node in the focused chain, it gets an amber hairline underline.
- **⌘K CommandPalette** (Radix Dialog). Jump to a chain, agent, HCS seq, or tx hash. Pasting a 64-hex string looks it up as a commit hash.
- **ProofFooter.** Persistent links to the registry topic, vault address and build SHA. Mono `micro`.
- **Document title** is live: `▼ HBAR 63% · FOMC chain · Domino` while a chain is open. This is the Hyperliquid pattern.

---

## 6. The signature interaction: **The Topple**

It lives in `DominoChain` (`/chains/[id]` and the landing hero). This is the thing judges remember. Build it first and polish it most.

### 6.1 Anatomy of the stage

```
 FOMC-2026-12 · REGISTERED HCS #1 · SPEC 9f3a…c21e                                    [REPLAY ▸]
 ┌──────────┐                         ┌──────────┐                         ┌──────────┐
 │ US2Y  ▲  │  IF US2Y UP   ███████▌ 0.72 │ DXY   ▲  │  IF DXY UP  ██████░ 0.61  │ BTC   ▼  │ ...
 │ ≥ +5bp   │  ═══════════●═══════════▶  │ ≥ +0.15% │  ═════════════════════▶  │ ≤ -0.75% │
 │──── ◆ ───│  IF NOT       ██▌     0.21 │──── ◆ ───│  IF NOT    ███░    0.33  │──── ◆ ───│
 │  ● ●     │        Δ 0.51 ⟧            │  ● ● ●   │        Δ 0.28 ⟧          │  ● ●     │
 │  58%     │                            │  47%  +9pp                           │  31%     │
 └──────────┘                            └──────────┘                          └──────────┘
 ━━━━━━━━━━━━[19:00──20:00]━━━━━━━━━━━━━━━[20:00──21:00]━━━━━━━━━━━━━━━━━━[21:00────23:00]━━━━  WindowRuler
                        ▲ NOW 19:42Z (amber line spans the stage)
```

- **DominoTile** (112×224 standard, 132×264 hero; radius `tile`, `shadow-tile`, face `bone-200`):
  - **Top half:** symbol slug (`US2Y`, `DXY`, `BTC`, `HBAR`, `CPI`, `KALSHI`) with a direction glyph (▲ up / ▼ down, SVG). Under it, a 2-line short label (`≥ +5bp / 1h`). Ink text.
  - **Spinner bar:** a 1px ink line across the tile at 50% height, with a 6px brass dot (`#B8925A`) centred on it, like a real domino spinner.
  - **Bottom half:** **pips** (0–6, from `round(p * 6)`) in the standard domino layouts, ink 9px dots. Under the pips, the probability in `prob-xl` (Newsreader 44) in ink. The pips are a glance cue. The number is the source of truth.
  - **Window progress:** a 3px bar along the bottom edge inside the tile. It is amber while the window is open and fills by elapsed fraction.
  - Hover or focus raises the tile 2px. Click selects it and opens the LinkInspector for the incoming link (or the root inspector).
- **LinkRail** (between tiles, flexible width with a 160px minimum):
  - **Upper lane `IF PARENT`:** a 6px track (`ink-750`) with the fill showing consensus `P(child|parent)`, the value in `data-sm`, and **agent ticks** (1px × 10px marks in each agent's identity hue at their revealed value; before reveal, shown as hollow lock glyphs at the right end). A **baseline marker** (hollow 7px diamond in `fg-300`) shows the market or historical baseline.
  - **Lower lane `IF NOT`:** the same for `P(child|¬parent)`.
  - **Informativeness bracket** `⟧ Δ 0.51` on the right joins the two lane values. Bracket thickness scales 1–3px with Δ. If Δ < 0.05, the bracket goes `fg-500` and is labelled "weak link".
  - **Spine:** an SVG path (`d3.linkHorizontal`) from the parent tile's right-middle to the child tile's left-middle, 1.5px `line-600`, with an arrowhead. A branching chain fans out vertically.
- **WindowRuler:** a proportional time axis under the tiles. Each node's window is a bar: hatch if void, amber if open, yes/no colour if resolved, `line-600` if scheduled. Leader lines join each bar to its tile. A vertical **NOW** line (1px amber with an `NOW 19:42Z` flag) crosses the whole stage and moves in real time.

### 6.2 Tile states

| State | Trigger (from ledger) | Visual |
|---|---|---|
| `scheduled` | now < window.start | Face `bone-600` at 70%, dashed 1px `bone-400` outline, no shadow, top slug `OPENS 20:00Z` |
| `open` | start ≤ now < end | Full bone face, `glow-amber`, amber progress bar, `LIVE` slug with a 1.6s amber breathing dot |
| `awaiting` | now ≥ end, no resolution message yet | Amber shimmer sweep across the face every 2.4s, slug `RESOLVING…` |
| `resolved_yes` | `outcomes[id] === true` | **Topples** (§6.3). Rests flat with a `HAPPENED` plate. Edge `glow-yes`. |
| `resolved_no` | `outcomes[id] === false` | Stays upright. A coral 3px strike is drawn diagonally across the face (pathLength 0→1, 260ms). Face dims to 80%. `DID NOT HAPPEN` plate. |
| `invalid` | resolution status `invalid` (in `unresolved` with an invalid reason) | `hatch-void` over the face, `VOID` plate, reason in tooltip (e.g. "end print confidence too wide (0.00612)"). Downstream links show "UNGRADABLE: parent void", dashed. |
| `needs_review` | status `needs_review` | `review-400` 1px outline and `IN REVIEW 1/2` slug. Links to the treasury hold, if any. |

The resolved plate is mono `slug`, on `yes-400` / `no-400` / `void-400` fill with ink text: `HAPPENED · HCS #37`, which links to HashScan.

### 6.3 The Topple sequence (when a `resolution` message arrives over SSE, or the replay crosses it)

All times are relative to the moment the client applies the message.

| t (ms) | Element | Animation |
|---|---|---|
| 0 | `HcsTimeline` | The new row slides in from the top (y −12 → 0, `settle`). Its seq chip flashes amber. `scanline-live` runs on the panel. |
| 0 | `PythEvidence` | Start and end prints pin onto the evidence sparkline as two markers, with the threshold band shaded. |
| 0–180 | Resolving tile | Anticipation: the tile rotates −3° (leaning back) about its bottom-left corner, `ease.inOut`. |
| 180–830 | Resolving tile, **YES** | The tile falls forward: `rotate: 0 → 90°` with `transformOrigin: "100% 100%"`, `spring.topple` (overshoot to about 94°, settles at 90°). At about 70% of the rotation, a 2px **impact shake** runs on the stage (x: 0, −2, 2, −1, 0 over 160ms). A 1-frame bone-white flash appears at the contact point. At settle, the face content crossfades (120ms) into a horizontal `HAPPENED` plate that reads correctly (counter-rotated −90°). The tile slot is reserved at max(tile width, tile height) so the fallen tile never overlaps the rail. |
| 180–440 | Resolving tile, **NO** | No fall. The tile shudders (rotate 0 → −3° → 1.5° → 0) and the coral strike draws. The rail's `IF PARENT` lane dims to 25% with a 1px strike, and `IF NOT` lights. |
| 830 (YES) / 440 (NO) | Rail to child | **Propagation pulse:** an amber 6px dot with a 40px gradient trail travels the spine path (SVG `offsetPath`, or motion animating `pathLength` on a dashed overlay) over `hopMs` 520ms, `ease.outExpo`. The **taken lane** fill brightens (+20% luminance) and gets a 1px amber outline. The other lane dims to 25%. |
| +520 | Child tile | On pulse arrival: the child's probability **NumberRoll**s from the old to the new value (spring.number). The pips re-layout, each pip scaling in or out at 60ms stagger. A **DeltaChip** (`+22pp`, yes/no tinted by direction, *not* by goodness) pops in next to the number (scale 0.8 → 1, `settle`) and holds `chipHoldMs` 2600ms, then shrinks to a small ghost tick on the tile. A **ghost marker** for the old value stays on the child's incoming lanes for 4s. |
| +140 per hop | Grandchildren | The pulse continues down the chain with a `staggerMs` 140ms delay per hop. Each downstream tile updates the same way. The trail opacity decays by 0.15 per hop, showing that the shock fades. |
| after last hop + 200 | `DeskPanel` | Shows `RE-DECIDING…` with an amber scanline for 600ms, then the new `TradeDecisionCard` slides in at the top of the feed. If the action is `abstain`, the card says why (e.g. "Edge 11bps < fees 30bps after DXY miss"). |
| same | Document title and tape | The title updates. The ticker underline moves to the next live node. |

**Implementation notes**
- Probabilities come from `currentProbabilities(spec, forecast, outcomes)` in `@domino/core`, computed twice (before and after the new outcome). `probabilityShift(before, after)` gives the deltas for the chips.
- Drive the sequence from one `useToppleSequencer(chainId)` hook. It queues resolution events and plays them **one at a time**, so two resolutions arriving together still animate in order. It exposes `phase` per node and per link to the tile and rail components.
- Each tile has one `motion.div` for rotation (outer) and an inner element for content counter-rotation. The SVG layer for rails and pulse is a sibling with `pointer-events: none`.

### 6.4 Replay scrubber ("Rebuild from consensus")

```
 [◀◀] [▶] ━━━━━━━━━━━━━●━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━  HCS #23 / 47   1×  2×  8×   [LIVE]
         │reg  │││││ commits      │res  │res   │res      reveals ││││  grades │││
```
- A track along the bottom of the stage. **Each HCS message is a tick**, coloured by type: register bone, commit `fg-300`, resolution yes/no/void, reveal amber, grade yes-400. Rejected messages (late or duplicate commits) are coral ticks with an `×` glyph.
- Scrubbing to message k runs `buildLedger(records.slice(0, k + 1), opts)` (from `@domino/hedera`, pure and fast for under 1k records) and renders that state. **The UI state is literally a fold over consensus.** Put the caption under the scrubber: "State rebuilt from HCS messages 1–23. Nothing here comes from our database."
- Play runs the sequence at 1×, 2× or 8× (one message per 700ms at 1×). Resolution messages trigger the full Topple. Dragging skips the animations.
- `LIVE` snaps to the head and follows the SSE stream. The landing hero autoplays the replay in a loop when no chain is currently live. It is always labelled `REPLAY · FOMC-2026-12`. It never presents a replay as live.

### 6.5 Unseal (reveal moment)
- Before reveal, the LinkInspector shows agent rows as **sealed**: a lock glyph, the commit hash (`HashChip`), `HCS #12`, and the probability cells show `▒▒▒▒` blocks in `ink-750`.
- When an agent's `reveal` message arrives (or the replay crosses it), each sealed cell runs a 500ms **decode scramble**: random hex digits that settle left to right into the real numbers (`0.72`). Then a `VERIFIED` chip appears: an SVG check in yes-400, "sha256 match". If verification fails (the ledger rejected the reveal), the row shows a coral `MISMATCH` chip with the ledger's reason string.

---

## 7. Routes

Each route section gives a wireframe, components, states and interactions. All pages use the shell from §5.

### 7.1 `/`: live landing

```
┌───────────────────────────────────────────────────────────────────────────────────────────┐
│ SLUG: LIVE · FOMC-2026-12 · NODE 2/4 OPEN                                (or REPLAY · …)  │
│                                                                                           │
│  Every link,                         ┌─────── HERO STAGE (DominoChain variant="hero") ──┐ │
│  graded.                             │  [tile]──rail──[tile]──rail──[tile]──rail──[tile]│ │
│  (display-xl, italic "graded")       │  ━━━━━━━━━━━━━━ WindowRuler + NOW ━━━━━━━━━━━━━━  │ │
│                                      └───────────────────────────────────────────────────┘ │
│  AI agents forecast chains of linked market events. Each link is graded on its own        │
│  as Pyth prints resolve it. Every forecast is sealed on Hedera before the event.          │
│  [Open the FOMC chain →]  [How grading works]                                             │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ STAT STRIP (4 cells, hairline-separated)                                                  │
│  LINKS GRADED 1,912 │ HCS MESSAGES 1,284 │ AGENTS 6 · 5 REVEALED │ PAID $412.50 · 2 HELD │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ HOW A CHAIN LIVES: 5 numbered columns (editorial)                                         │
│  01 Register   02 Seal   03 Resolve   04 Reveal & grade   05 Pay                          │
│  each column: mini illustration (tile states), 2 lines of copy, a real HCS #seq link      │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ LIVE NOW (ChainCard ×3)          │ DESK (latest 3 TradeDecisionCards)  │ LATEST HCS (10)  │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ NODE SKILL vs TRANSMISSION SKILL (SkillScatter, compact) → /leaderboard                   │
└───────────────────────────────────────────────────────────────────────────────────────────┘
```

- Components: `HeroHeadline`, `DominoChain variant="hero"`, `StatStrip`, `LifecycleExplainer`, `ChainCard`, `DeskFeed compact`, `HcsTimeline compact`, `SkillScatter compact`.
- Hero layout: on ≥1280px, a 5/7 split (headline left, stage right). On smaller screens the stage moves under the headline at full width.
- Entry: the headline words blur in with 60ms stagger. The tiles drop in from y −24 with 80ms stagger (`settle`). Then the replay or live sequence starts after 600ms.
- States:
  - Loading: the headline renders immediately (static). The stage shows 4 skeleton tiles: bone-600 at 30% with a slow 1.8s shimmer. The stats show `—`.
  - Error (mirror unreachable): the stage plays the bundled fixture replay with the slug `REPLAY · OFFLINE FIXTURE` and an amber NetworkPill.
  - Empty (no chains registered): the hero still shows the fixture replay. The "Live now" column shows "No chain is live. Next: CPI-2026-12 opens Dec 10 13:30Z" with a countdown.

### 7.2 `/chains`: index

```
┌ CHAINS (display-lg) ───────────────────────────── [LIVE 1] [UPCOMING 2] [SETTLED 14]  [ALL TYPES ▾] ┐
│ FEATURED (ChainCard size="lg")                                                                       │
│  FOMC decision → yields → dollar → BTC → HBAR                 LIVE · node 2/4 · closes in 00:17:42   │
│  [▯][▯][▯][▯] MiniChain    6 sealed commits · topic 0.0.5012345 ↗                                      │
├──────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ TABLE                                                                                                │
│ CHAIN              NODES         STATUS     COMMITS  NEXT EVENT        ROOT P   TOPIC        SPEC   │
│ cpi-2026-12        ▯▯▯▯          UPCOMING   0/6      opens 13:30Z      —        0.0.50…  ↗   9f3a…  │
│ hourly-btc-hbar-…  ▮▯            SETTLED    5/6      graded            0.44     0.0.50…  ↗   c1d0…  │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
- `MiniChain`: 10×20 tiles joined by 8px hairlines, using the tile state colours (fallen tiles drawn as 20×10). This is the "sparkline" of the app.
- Filters: a `ToggleGroup` for status and a type select (macro / hourly). Sortable columns. Row hover is `ink-800`. Rows are links (whole row clickable, with a focus ring).
- Hourly chains are grouped into one collapsible row per day: "24 hourly BTC→HBAR chains · 22 graded · mean transmission skill +0.031".
- States: skeleton is 8 rows of hairline-separated shimmer bars. Empty shows "No chains registered on topic 0.0.x yet." with the topic link. Error shows an inline banner (`no-900` bg, coral left rule) with a "Retry" button.

### 7.3 `/chains/[id]`: the signature view

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ FOMC-2026-12 · REGISTERED HCS #1 ↗ · SPEC 9f3a…c21e ⧉ · COMMIT DEADLINE 18:30Z (passed)            │
│ FOMC decision → yields → dollar → BTC → HBAR                     (display-lg)                         │
│ [Consensus: DESK ▾ | REVEALED MEAN]     [Verify a reveal]     [Share ↗]                            │
├──────────────────────────────────────────────────────────────────────────────────────────────────────┤
│                                                                                                      │
│                  STAGE: DominoChain (bg-grid) + WindowRuler + NOW line                               │
│                                                                                                      │
│  [◀◀][▶] ━━━━━━━━━━━━━━━━━━━━━━●━━━━━━━━━━━━━━━━━━━━━━━━━━━  HCS #23/47  1× 2× 8×  [LIVE]           │
├──────────────────────────────┬──────────────────────────────────┬────────────────────────────────────┤
│ LINK INSPECTOR (5 cols)      │ HCS TIMELINE (4 cols)            │ DESK (3 cols)                      │
│ US2Y → DXY · us2y->dxy       │ #47 grade   agent-rates  +0.118  │ HBAR/USDC  −1,250 USDC hedge       │
│ ProbabilityBar pair (large)  │ #46 grade   agent-fx     −0.042  │ ┌ DecisionCard (latest) ───────┐  │
│ AGENT   P|PAR  P|¬PAR  Δ  SC │ #45 reveal  agent-crypto ✓       │ │ RESIZE −40% · executed ↗     │  │
│ rates   0.72   0.21  .51 ... │ #37 resol.  dxy_up  YES  Pyth ⧉  │ │ edge 38bps > fees 30bps      │  │
│ fx      [lock] 9f3a… HCS #12 │ #12 commit  agent-fx  9f3a…      │ └──────────────────────────────┘  │
│ BASE    0.64   0.30  .34     │ … (virtualised)                  │ PYTH EVIDENCE (for selected node)  │
│ RATIONALE (revealed)         │ filter: [all|commit|res|reveal|  │ sparkline, start/end prints,       │
│ CRITIC CHALLENGE + reply     │          grade|rejected]         │ conf band, threshold, updateHash   │
└──────────────────────────────┴──────────────────────────────────┴────────────────────────────────────┘
│ GRADES (after reveal): AgentChainScoreTable: per agent × per link log score and skill, total        │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Components and behaviour:
- `ChainHeader`: slug line (HcsChip, HashChip for `specHash`), title, `ConsensusSourceToggle`, `VerifyRevealButton` (opens `VerifyDrawer`).
- `DominoChain variant="full"` + `ReplayScrubber` (§6).
- `LinkInspector`: driven by the selected tile (defaults to the first unresolved link, or the last resolved one).
  - `ProbabilityBarPair` large (lanes 10px).
  - `AgentForecastTable`: rows are the assigned agents plus the `BASELINE` row. Columns: agent (avatar + name), `P|parent`, `P|¬parent`, Δ, and after grading, `log score` and `skill` (SkillValue coloured). Sealed rows follow §6.5.
  - `RationaleBlock`: revealed rationale per agent in `body` Geist, with a quote rule in the agent's hue.
  - `CriticExchange`: the critic's challenge ("Why should 2Y move DXY this time, with EUR data at 10:00?") and the specialist's reply, as two indented blocks. *If the critic messages are not on HCS, label them "off-chain note".*
  - For the root node, the inspector shows `P(root)` per agent instead of lanes.
- `HcsTimeline`: virtualised list (`@tanstack/react-virtual`) of `TopicRecord`s, newest first. Row: `#seq` (HcsChip linking to HashScan), type slug with colour dot, actor (agent avatar or `RESOLVER`), one-line summary, consensus time (relative, absolute in tooltip). Rejected messages (from `ledger.rejected`) are struck through with the reason in coral `data-sm`. Filter chips at the top. Clicking a row selects the related node or agent and scrubs the replay to that seq.
- `DeskPanel`: current position (pair, size, avg entry, unrealised P&L), the latest `TradeDecisionCard`, and a link to `/trades?chain=id`.
- `PythEvidence`: for the selected price node, a visx line of Pyth prints over the window (±15 min padding). Shaded confidence band. Start and end prints as ringed dots with labels (`start 4.131 @19:00:00Z`, `end 4.182 @20:00:01Z`). The threshold drawn as a dashed horizontal at `start ± threshold`. Result text: `return +0.051 vs up 0.05 → HAPPENED`, mirroring `Resolution.detail`. `updateHash` appears as a HashChip. For `kalshi_shift`, show implied probability (0–100%) instead. For `release_value`, a single big value against the threshold, with the BLS series label.
- `AgentChainScoreTable` (after the first grade): rows are agents, columns are links in topo order. Cells show skill, coloured with the diverging scale. Final columns: `total` and `reward` (USDC from `rewardUnits`, 6 decimals) with a payout status chip linking to `/treasury#payout-id`.
- States:
  - Loading (`loading.tsx`): the header renders from the spec if cached. The stage shows skeleton tiles. The panels show 6 shimmer rows.
  - Not found: "No chain `{id}` on the registry topic." Show the topic link and a link back to `/chains`.
  - Pre-commit-deadline: the inspector shows "Agents are sealing forecasts. 4/6 committed." with a countdown ring to the deadline. Hash rows appear as commits land.
  - Pre-reveal: all agent cells are sealed. The consensus toggle is forced to `DESK`, and `REVEALED MEAN` is disabled with the tooltip "Available after reveal".
  - Void node: §6.2. The grades table shows `—` with "parent void" for affected links.
  - Mirror lag: a NetworkPill warning plus an amber banner "Showing state as of HCS #41 (mirror 48s behind)".
- Interactions:
  - Arrow keys move tile selection. `Space` plays or pauses the replay. `[` and `]` step one message. `L` jumps to live.
  - Hovering a lane shows a tooltip with all agent values and the baseline, plus the formula `P(child) = P(parent)·P(c|p) + (1−P(parent))·P(c|¬p)` with the numbers filled in.
  - Clicking an agent tick on a lane highlights that agent's row and ticks across the whole chain (the other agents dim to 30%).

### 7.4 `/agents`: roster

```
┌ AGENTS (display-lg)     6 forecasters · 1 critic · 1 resolver · 1 desk · 1 buyer   [ROLE ▾] [SORT ▾] ┐
│ ┌──────────────────────┐ ┌──────────────────────┐ ┌──────────────────────┐ ┌──────────────────────┐ │
│ │ [avatar 56]  RATES   │ │ [avatar]  FX         │ │ [avatar]  CRYPTO     │ │ [avatar]  POLICY     │ │
│ │ agent-rates-01       │ │ agent-fx-01          │ │ …                    │ │ …                    │ │
│ │ HCS-14 0.0.501…  ↗   │ │                      │ │                      │ │                      │ │
│ │ SKILL +0.084 ±0.031  │ │                      │ │                      │ │                      │ │
│ │ n_eff 38 · 4 types   │ │                      │ │                      │ │                      │ │
│ │ ▁▂▃▅▃▆▇ (skill spark)│ │                      │ │                      │ │                      │ │
│ │ last commit HCS #12  │ │                      │ │                      │ │                      │ │
│ │ paid $96.00          │ │                      │ │                      │ │                      │ │
│ └──────────────────────┘ └──────────────────────┘ └──────────────────────┘ └──────────────────────┘ │
│ NON-FORECASTING AGENTS (compact rows): Critic · Resolver (earns nothing) · Desk · Buyer (x402)       │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
- `AgentCard`: a "dossier card", `ink-850` with a hairline. The top 3px border uses the agent's hue. Skill uses `SkillValue` with a shrinkage interval whisker. A sparkline (visx, 120×24) shows rolling skill.
- Resolver card copy: "Resolves nodes from pre-registered sources. Earns nothing from forecasts." This highlights the separation of roles for governance judges.
- States: skeleton cards (4). Empty: "No agents registered (HCS-14)". Error banner.

### 7.5 `/agents/[id]`: track record

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ [AgentAvatar 96]  agent-rates-01                                                      (display-lg)  │
│ RATES SPECIALIST · HCS-14 0.0.5013377 ↗ · payer 0.0.4821 ↗ · payee 0x91…7a ↗ (registered ✓)        │
├────────────┬────────────┬────────────┬────────────┬──────────────────────────────────────────────────┤
│ SKILL      │ NODE SKILL │ TRANS.SKILL│ n_eff      │ PAID / HELD                                      │
│ +0.084     │ +0.021     │ +0.112     │ 38         │ $96.00 · $12.50 held                             │
├────────────┴────────────┴────────────┴────────────┴──────────────────────────────────────────────────┤
│ PER-LINK SKILL HEATMAP (SkillHeatmap)                         │ CALIBRATION (CalibrationPlot)        │
│ rows: link types (root:fomc->us2y, us2y->dxy, …)              │ reliability diagram, 10 bins         │
│ cols: chains in time order (or weeks for hourly)              │ dot size = count, diagonal = perfect │
│ cell: skill vs baseline, diverging colour, ⊘ = void, ▒ = n/a  │ + Brier, log score, sharpness stats  │
├───────────────────────────────────────────────────────────────┴──────────────────────────────────────┤
│ COMMIT / REVEAL HISTORY (CommitRevealTable)                                                          │
│ CHAIN        COMMIT     HASH         REVEAL     VERIFIED  LINKS  LOG SCORE  SKILL   REWARD  PAYOUT  │
│ fomc-2026-12 HCS #12 ↗  9f3a…c21e ⧉  HCS #45 ↗  ✓ sha256  3      −1.204     +0.118  $12.50  HELD (t) │
│ hourly-…     HCS #3  ↗  …            —          UNREVEALED (scored worst-case −9.210)  coral row      │
├──────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ RECENT RATIONALES (revealed)  · cards in the agent's hue                                             │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
- `SkillHeatmap`: visx heatmap with 18×18 cells and 2px gaps, radius 2. The colour maps skill to the 9-step diverging scale, clamped at ±0.25. Each cell's tooltip shows link type, chain, the agent's P vs baseline P, outcome, log score, skill, and the HCS grade seq. Row headers show n_eff and the shrunk mean per link type. **Node skill rows (root:\*) and transmission rows (a->b) are grouped under two slug subheads**, which makes the product's main idea visible.
- `CalibrationPlot`: 320×320. x is forecast probability bin, y is observed frequency. Diagonal is a `fg-500` dashed line. Points are circles in the agent hue, with area proportional to count and Wilson 90% interval whiskers. Under the plot are three stats: Brier, mean log score and sharpness. If n < 20: show an overlay "Too few graded links for calibration (n=12). Shrinkage applied." Do not hide the plot.
- `CommitRevealTable`: unrevealed commits get a coral left rule and the text "scored worst-case". The `VERIFIED` cell can be clicked to open the `VerifyDrawer` prefilled.

### 7.6 `/leaderboard`

```
┌ LEADERBOARD (display-lg)   [ALL TIME | 7D | THIS CHAIN ▾]  [LINK TYPE ▾]  baseline: market-implied ┐
│ ┌──────────────── SkillScatter (signature #2) ─────────────────┐  ┌── NOTES ──────────────────────┐ │
│ │ y: TRANSMISSION SKILL  ("if A, how likely is B?")            │  │ Copying the baseline earns 0. │ │
│ │ x: NODE SKILL ("is A likely?")                               │  │ Shrinkage toward baseline;    │ │
│ │ quadrants: "Reads the chain" / "Reads events" / ...          │  │ n_eff shown; < 10 greyed.     │ │
│ │ points = agents (avatar dots), ellipse = uncertainty         │  └───────────────────────────────┘ │
│ └──────────────────────────────────────────────────────────────┘                                    │
│ RANK AGENT          SKILL     NODE     TRANS.    n_eff  LINKS  BEST LINK TYPE    PAID     TREND      │
│ 1    rates-01       +0.084    +0.021   +0.112    38     52     us2y->dxy +0.19   $96.00   ▁▃▅▆▇      │
│ 2    crypto-01      +0.051    …                                                                       │
│ —    BASELINE        0.000     0.000    0.000    —      —      —                 —        ────       │
│ 5    fx-01          −0.012    …   (negative rows: coral skill text, not coral row)                   │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
- `SkillScatter`: 560×420, axes centred on 0, crosshair hairlines `line-600`. Quadrant labels in `slug` `fg-500`: top-right "READS EVENTS AND LINKS", top-left "READS LINKS ONLY", bottom-right "READS EVENTS ONLY", bottom-left "BELOW BASELINE". Points are 28px AgentAvatars with an uncertainty ellipse (agent hue at 15% fill). Hover shows the agent card tooltip. Changing the time filter animates the points with `settle`.
- The table has a pinned `BASELINE` row at 0.000, so readers see that the baseline is the bar to beat. Rows with n_eff < 10 render at 55% opacity with the tooltip "Not enough graded links to claim skill".
- Rank changes since the last epoch appear as `▲2` / `▼1` slugs.

### 7.7 `/treasury`: Bloxchain governed account (Base Sepolia)

```
┌ TREASURY (display-lg)  Bloxchain governed Account on BASE SEPOLIA ●  account 0x3c…e1 ↗ · vault 0x7a…91 ↗ ┐
├──────────────────┬───────────────────────────┬───────────────────────────┬────────────────────────────┤
│ VAULT BALANCE    │ PER-PAYOUT CAP            │ EPOCH CAP (epoch 14)      │ PATH                       │
│ 4,587.50 USDC    │ 25.00 USDC                │ ████████░░ 162.5/200 USDC │ DELAYED ONLY · lock 15m    │
│ (display-md)     │                           │ resets in 03:12:09        │ instant path: NOT CONFIG.  │
├──────────────────┴───────────────────────────┴───────────────────────────┴────────────────────────────┤
│ PENDING (TimelockQueue)                                                                              │
│ ┌ PayoutRow ──────────────────────────────────────────────────────────────────────────────────────┐ │
│ │ (CountdownRing 09:41)  12.50 USDC → agent-rates-01 0x91…7a ✓registered                          │ │
│ │ for grade HCS 0.0.5012345 #47 ↗ · reason: price-resolved link · requested by SETTLER 0x…        │ │
│ │ HELD · releases 14:22:00Z · [approve disabled until release]  tx ↗                              │ │
│ └─────────────────────────────────────────────────────────────────────────────────────────────────┘ │
│ (judgment-call payout) HELD FOR REVIEW · review-400 tag · approver must act after lock             │
├──────────────────────────────────────────────────────┬───────────────────────────────────────────────┤
│ GOVERNANCE LOG (PayoutLog) [ALL|ALLOWED|HELD|REJECTED]│ ROLES (RoleMap)                              │
│ 14:02 ALLOWED   12.50 → rates-01  grade #41  tx ↗    │ OWNER     cold 0x0a…  ◇                       │
│ 13:58 REJECTED  10.00 → 0xdead…  NotPayee(0xdead…) ↗ │ RECOVERY  cold 0x0b…  ◇                       │
│ 13:55 REJECTED  approve before release  ↗            │ SETTLER   0x5e…  can REQUEST                  │
│ 13:51 REJECTED  agent-fx grantRole(self)  ↗          │ APPROVER  0x6f…  can APPROVE (after lock)     │
│ 13:40 CANCELLED 8.00 held review ↗                   │ BROADCASTER 0x7c… never an agent              │
│                                                      │ AGENTS    payees only, no roles               │
├──────────────────────────────────────────────────────┴───────────────────────────────────────────────┤
│ POLICY (PolicyTable): Action → Result, with the latest on-chain example tx for each row             │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
- `VaultStat`: `display-md` serif number with the unit as an `slug` suffix. It rolls on change.
- `CapMeter`: a 6px segmented bar (10 segments). It is amber over 80% and coral at the cap. The epoch countdown shows below.
- `TimelockQueue`: `PayoutRow` with a `CountdownRing` (36px, 2px stroke, amber arc depleting clockwise, time in mono inside). At release it flips to yes-400 with the slug `RELEASABLE`. The approve action is **display only**. The UI never signs anything (state this in a footnote: "Approvals are signed by the approver wallet, not this dashboard."). Early-approval attempts appear in the log as rejected.
- `PayoutLog`: rows coloured by status tag only (`ALLOWED` yes-400, `HELD` amber-400, `REJECTED` no-400, `CANCELLED` fg-400, `REVIEW` review-400). **Rejected rows show the exact custom error** from `PayoutVault.sol` (`NotPayee(address)`, `OverPayoutCap(amount, cap)`, `OverEpochCap(wouldBe, cap)`, `AlreadyPaid(gradeId)`) or the Bloxchain revert (early approval, role denied) in mono coral, plus a BaseScan link to the failed tx. These rows are the Bloxchain demo, so they get equal visual weight to allowed rows.
- `RoleMap`: a small SVG diagram. Roles are hairline boxes. Arrows show *request → (timelock) → approve → broadcast → vault.payout*. The agents box sits outside with a dashed "payee" arrow only. Hovering a role highlights its log rows.
- `PolicyTable`: the 5-row table from idea.md §6. Each row links to its most recent example tx ("see it happen ↗").
- Live: new treasury events animate in (row slides in, `glow-yes` or `glow-no` pulse once for 900ms).
- States: loading shows skeleton stats and rows. If the RPC is unreachable, show a banner "Base Sepolia RPC unreachable; showing last indexed block #…". Empty queue: "No payouts waiting. Every payout uses the delayed path."

### 7.8 `/trades`: desk decisions

```
┌ TRADES (display-lg)   Desk agent · HBAR/USDC on SaucerSwap · account 0.0.48xx ↗                      ┐
├───────────────────┬───────────────────┬───────────────────┬──────────────────┬──────────────────────┤
│ POSITION          │ P&L (since start) │ DECISIONS         │ ABSTAINS         │ GUARDRAILS           │
│ −1,250 USDC hedge │ +$18.42           │ 14                │ 6 (43%)          │ ✓ cap ✓ allowlist    │
│                   │                   │                   │                  │ ✓ slippage ● kill sw.│
├───────────────────┴───────────────────┴───────────────────┴──────────────────┴──────────────────────┤
│ HBAR PRICE + DECISION MARKERS (DeskChart): visx line, markers ▲ open ▼ reduce ◆ hedge ○ abstain     │
│ vertical amber rules at node resolutions (labelled "DXY resolved YES · HCS #37")                    │
├──────────────────────────────────────────────────────────────┬──────────────────────────────────────┤
│ DECISION FEED (DeskFeed)                                     │ FILTER [ALL|EXECUTED|ABSTAIN|CO-SIGN] │
│ ┌ TradeDecisionCard ───────────────────────────────────────┐ │ CHAIN [all ▾]                          │
│ │ 21:00:04Z · after DXY resolved YES (HCS #37)             │ │                                        │
│ │ RESIZE HEDGE  −40%  · EXECUTED · tx 0.0.48xx@169… ↗      │ │ EDGE vs FEES (histogram of decisions) │
│ │ Model P(HBAR down) 0.63  vs market 0.48                  │ │                                        │
│ │ EdgeBar: [■■■■■■■■ edge 38bps | fees 30bps | buffer 5 ]  │ │                                        │
│ │ "DXY up confirms the transmission. BTC link still …"     │ │                                        │
│ │ guardrails ✓ size cap ✓ allowlist ✓ slippage 0.4%<1%     │ │                                        │
│ └──────────────────────────────────────────────────────────┘ │                                        │
│ ┌ ABSTAIN · 20:00:03Z · after US2Y resolved NO ─────────────┐ │                                        │
│ │ "Upstream miss removes edge: 11bps < fees 30bps." No tx.  │ │                                        │
│ └──────────────────────────────────────────────────────────┘ │                                        │
│ ┌ AWAITING CO-SIGN · scheduled tx 0.0.9xx ↗ · CountdownRing │ │                                        │
└──────────────────────────────────────────────────────────────┴──────────────────────────────────────┘
```
- `TradeDecisionCard`: a left 3px rule by status (yes-400 executed, fg-400 abstain, amber awaiting co-sign, no-400 blocked). The action is set in `title` uppercase mono. The reasoning is in `body`. The trigger line links to the HCS resolution that caused it.
- `EdgeBar`: a stacked horizontal bar of `edgeBps` vs `feesBps + bufferBps`. Edge fills teal if it clears the threshold, otherwise `fg-500` with a coral threshold tick.
- **Abstain cards get equal weight to trades.** The idea doc says the desk's edge is often in abstaining. They carry the stated reason in a `display-md` italic pull quote when the card is the first in the feed.
- `GuardrailList`: each guardrail is a row with a check or cross SVG, a name, and its value vs limit (`slippage 0.4% < 1.0%`). The kill switch shows `ARMED` (yes) or `TRIPPED` (no).
- States: an empty feed shows "The desk hasn't acted yet. It sizes before the root event and re-decides on every resolution."

### 7.9 Shared overlay: `VerifyDrawer`
A right-side Radix Dialog (480px). Inputs: a reveal JSON (or "load from HCS #seq"), and the commit hash (or "load from HCS #seq"). The drawer computes `sha256(canonicalJson({forecast, salt}))` in the browser and shows the two hashes aligned character by character. Matching characters are yes-400. The first mismatch and everything after it are coral. Result line: `MATCH · this forecast was sealed at HCS #12, 18:12:44Z, before the deadline 18:30:00Z`. No server round-trip; state this in the drawer footer.

---

## 8. Component inventory

All components live under `components/`. Props are TypeScript. Types come from §9.

### 8.1 Chain (`components/chain/`)

```ts
type Variant = "hero" | "full" | "mini";

interface DominoChainProps {
  chain: ChainView;                 // spec + node/link views at the current replay position
  variant: Variant;
  selectedNodeId?: string;
  onSelectNode?(nodeId: string): void;
  consensusSource: ConsensusSource; // "desk" | "revealed_mean"
  sequencer?: ToppleSequencerState; // phases per node/link; omitted in "mini"
  showRuler?: boolean;              // default true for hero/full
  now: number;                      // ms; drives NOW line and window progress
}

interface DominoTileProps {
  node: NodeView;
  size: "sm" | "md" | "lg";         // 10×20 mini, 112×224 full, 132×264 hero
  phase: TilePhase;                 // "idle" | "anticipate" | "falling" | "fallen" | "striking" | "struck" | "updating"
  probability: number;              // current
  previousProbability?: number;     // for DeltaChip + ghost
  selected?: boolean;
  onSelect?(): void;
}

interface LinkRailProps {
  link: LinkView;
  parentOutcome?: boolean;          // undefined = unresolved
  phase: "idle" | "pulsing" | "settled";
  agentTicks: { agentId: string; hue: number; pGivenParent?: number; pGivenNotParent?: number; sealed: boolean }[];
  baseline?: { pGivenParent: number; pGivenNotParent: number; source: BaselineSource };
  onTickClick?(agentId: string): void;
}

interface WindowRulerProps { nodes: NodeView[]; now: number; domain: [number, number] }
interface ReplayScrubberProps {
  records: TopicRecordView[]; position: number; isLive: boolean; speed: 1 | 2 | 8; playing: boolean;
  onSeek(i: number): void; onPlayPause(): void; onSpeed(s: 1 | 2 | 8): void; onGoLive(): void;
}
interface MiniChainProps { nodes: Pick<NodeView, "id" | "state">[] }
interface PipFaceProps { value: 0 | 1 | 2 | 3 | 4 | 5 | 6; size: number; animate?: boolean }
```

Also in this folder: `LinkInspector`, `AgentForecastTable`, `RationaleBlock`, `CriticExchange`, `ChainHeader`, `ConsensusSourceToggle`, `ChainCard`, `AgentChainScoreTable`, `PythEvidence`, `useToppleSequencer`.

### 8.2 Data display primitives (`components/primitives/`)

| Component | Props | Notes |
|---|---|---|
| `ProbabilityBar` | `{ value: number; previous?: number; baseline?: number; ticks?: {hue:number; value:number}[]; tone?: "neutral"\|"taken"\|"dimmed"; size?: "sm"\|"md"\|"lg"; label?: string }` | Track `ink-750`, fill `bone-200` (neutral), plus an amber outline when taken. Ghost marker for `previous` (1px `fg-300`, fades out over 4s). Baseline as a hollow diamond. |
| `ProbabilityBarPair` | `{ pGivenParent; pGivenNotParent; parentOutcome?: boolean; ... }` | Two lanes plus the Δ bracket |
| `NumberRoll` | `{ value: number; format: (n:number)=>string; flashOnChange?: boolean; className? }` | Per-digit odometer: each digit is a vertical strip of 0–9 translated by `spring.number`. Characters that are not digits swap instantly. Under reduced motion: instant swap plus a 600ms tint flash. |
| `DeltaChip` | `{ deltaPp: number }` | `+22pp` with a ▲/▼ SVG. Tinted by direction: up uses yes tint, down uses no tint. Text is always explicit, so colour is never the only signal. |
| `SkillValue` | `{ skill: number; interval?: [number,number]; nEff?: number }` | Signed 3dp. Colour from the diverging scale. Optional whisker. Dimmed if `nEff < 10`. |
| `StatusTag` | `{ status: NodeState \| PayoutStatus \| DecisionStatus }` | Uppercase `slug`, 18px high, radius `xs`. Filled for terminal states, outlined for in-flight. |
| `CountdownRing` | `{ until: number; from: number; size?: 28\|36\|48; label?: string; onElapsed?(): void }` | SVG arc (`stroke-dasharray`). Ticks once per second, with no per-frame animation except a smooth arc transition. Amber, then yes-400 at zero. Announces through `aria-live="polite"` once at zero. |
| `LiveDot` | `{ tone: "live"\|"ok"\|"warn"\|"down" }` | 6px dot. `live` breathes over 1.6s (opacity .4↔1). Static under reduced motion. |
| `Sparkline` | `{ values: number[]; tone?: "skill"\|"price"; width?; height? }` | visx LinePath, 1.25px, last point dot |

### 8.3 Proof (`components/proof/`)

| Component | Props | Notes |
|---|---|---|
| `HcsChip` | `{ topicId: string; seq: number; consensusTimestamp?: string; type?: DominoMessage["type"] }` | `HCS #47` mono with a type colour dot. Links to HashScan (see `lib/explorers.ts`). Tooltip shows the topic, seq and consensus time. |
| `HashChip` | `{ hash: string; label?: string; copy?: boolean }` | `9f3a…c21e`. Click copies, showing a 1.2s "copied" swap. Full value in the tooltip. |
| `TxLink` | `{ chain: "hedera"\|"base"; kind: "tx"\|"address"\|"topic"\|"account"\|"schedule"; value: string; label?: string; status?: "ok"\|"reverted" }` | Mono label with an ↗ glyph. A reverted status draws a coral strike-dot. Opens in a new tab with `rel="noreferrer"`. |
| `CommitRevealBadge` | `{ state: "sealed"\|"revealed_ok"\|"revealed_mismatch"\|"unrevealed_after_deadline"; commitSeq?: number; revealSeq?: number; hash?: string }` | Lock glyph (sealed), check (ok), cross (mismatch), hollow clock (unrevealed). |
| `HcsTimeline` | `{ records: TopicRecordView[]; rejected: ChainLedger["rejected"]; compact?: boolean; filter?: MessageType[]; onSelect?(seq:number): void }` | Virtualised |
| `VerifyDrawer` | `{ open: boolean; onOpenChange(o:boolean): void; prefill?: { commitSeq?: number; revealSeq?: number } }` | §7.9 |
| `ProofFooter` | `{ registryTopicId: string; vaultAddress: string; buildSha: string; messageCount: number }` | |

### 8.4 Agents (`components/agent/`)

```ts
interface AgentAvatarProps { agentId: string; size: 20 | 28 | 40 | 56 | 96; ring?: boolean }
```
**AgentAvatar is generated and deterministic.** Use `h = fnv1a32(agentId)`.
- The avatar is a **mini domino**: a rounded rect with ratio 1:2 (rotated 90° to read horizontally when `size ≤ 28`). Face `bone-200`.
- Left half pips = `h % 7`, right half pips = `(h >>> 3) % 7`. This gives 49 combinations, enough for the roster. Collisions break ties with the hue.
- **Identity hue** = `AGENT_HUES[(h >>> 6) % 8]`, where `AGENT_HUES = [18, 52, 96, 140, 188, 214, 262, 332]` (degrees). Render it as `oklch(0.78 0.11 hue)` for the 3px top band of the tile and for ticks. Note: 262 and 332 sit at low chroma 0.11 and read as periwinkle and rose, not saturated purple.
- The spinner dot uses the hue. There are no initials, emoji or photos.
- Export `agentHue(agentId): string` from `lib/avatar.ts` for charts, so colours match everywhere.

Also in this folder:
- `AgentCard { agent: AgentSummary }`
- `AgentHeader { agent: AgentProfile }`
- `SkillHeatmap { cells: SkillCell[]; rows: LinkTypeRow[]; columns: HeatmapColumn[]; clamp?: number }`
- `CalibrationPlot { bins: CalibrationBin[]; hue: string; stats: CalibrationStats }`
- `CommitRevealTable { rows: CommitRevealRow[] }`
- `SkillScatter { points: SkillPoint[]; compact?: boolean }`
- `LeaderboardTable { rows: LeaderboardRow[]; baselineRow: true }`

### 8.5 Treasury (`components/treasury/`)
- `VaultStat { label; valueUnits: string; decimals: 6; unit: "USDC" }`
- `CapMeter { usedUnits; capUnits; resetsAt? }`
- `TimelockQueue { payouts: PayoutRequest[] }`
- `PayoutRow { payout: PayoutRequest }`
- `PayoutLog { events: GovernanceEvent[]; filter }`
- `RoleMap { roles: RoleAssignment[] }`
- `PolicyTable { rows: PolicyRow[] }`

### 8.6 Trades (`components/trades/`)
- `DeskPanel { position: DeskPosition; latest?: TradeDecision }`
- `DeskFeed { decisions: TradeDecision[]; compact?: boolean }`
- `TradeDecisionCard { decision: TradeDecision; emphasis?: boolean }`
- `EdgeBar { edgeBps; feesBps; bufferBps }`
- `GuardrailList { checks: GuardrailCheck[] }`
- `DeskChart { prices: PricePointView[]; decisions: TradeDecision[]; resolutions: ResolutionMarker[] }`

### 8.7 Shell (`components/shell/`)
`TopBar`, `NavLink`, `NetworkPill`, `UtcClock`, `TickerTape`, `TickerItem`, `CommandPalette`, `ProofFooter`, `PageHeader { slug: string; title: string; actions?: ReactNode }`, `Panel { title?: string; slugRight?: ReactNode; children }`, `InlineBanner { tone: "warn"|"error"|"info"; children; action? }`, `Skeleton { shape: "row"|"tile"|"stat"|"card" }`, `EmptyState { title; body; action? }`.

---

## 9. Data contracts

### 9.1 Re-used package types (import; do not redefine)

```ts
// @domino/core
import type {
  ChainSpec, ChainNode, NodeSource,          // spec.ts
  ChainForecast,                             // forecast.ts  { chainId, agentId, root:{p}, links: Record<nodeId,{pGivenParent,pGivenNotParent}>, rationale? }
  Outcomes, LinkScore, ChainScore, LinkSkill,// scoring.ts
  Resolution, PricePoint,                    // resolve.ts
  CommitMessage, RevealMessage,              // commit.ts
} from "@domino/core";
import { currentProbabilities, probabilityShift, topoOrder, canonicalJson } from "@domino/core";

// @domino/hedera
import type {
  TopicRecord,                               // { sequenceNumber, consensusTimestamp "s.nanos", payerAccountId, message: DominoMessage }
  DominoMessage, RegisterMessage, ResolutionMessage, GradeMessage,
  ChainLedger, AgentEntry,                   // ledger.ts
} from "@domino/hedera";
import { buildLedger, consensusMs } from "@domino/hedera";
```

Note: `@domino/core` `commit.ts` imports `node:crypto`, and `@domino/hedera` `messages.ts` does the same (for `specHash`). Client bundles must not import those modules. Either (a) the API layer derives everything server-side and ships plain JSON, with the replay fold run in a **server action / route** `GET /api/chains/[id]/state?at=seq`, or (b) export browser-safe subpaths (`@domino/core/pure`, `@domino/hedera/ledger-pure`) that take a hash function as a parameter. **Recommended: (b)**, because client-side replay scrubbing has to be instant. Until then, use (a) with response caching per `at`.

### 9.2 View models (`apps/web/lib/types.ts`)

```ts
export type NodeState = "scheduled" | "open" | "awaiting" | "resolved_yes" | "resolved_no" | "invalid" | "needs_review";
export type ConsensusSource = "desk" | "revealed_mean";
export type BaselineSource = "market_implied" | "historical_rate";
export type MessageType = DominoMessage["type"]; // "register" | "commit" | "reveal" | "resolution" | "grade"

export interface TopicRecordView {
  seq: number;
  consensusTimestamp: string;   // "s.nanos" verbatim (for explorer links)
  consensusMs: number;
  payer: string;                // 0.0.x
  type: MessageType;
  actor: { kind: "agent"; agentId: string } | { kind: "resolver" } | { kind: "registrar" } | { kind: "grader" };
  summary: string;              // e.g. "dxy_up resolved YES · return +0.18% vs up 0.15%"
  nodeId?: string;
  rejectedReason?: string;      // from ChainLedger.rejected
}

export interface PythEvidence {
  feedId: string;
  symbol: string;
  start?: PricePoint & { updateHash: string };
  end?: PricePoint & { updateHash: string };
  series: { t: number; price: number; conf: number }[];   // for the sparkline, window ±15m
  threshold: NodeSource;                                   // drawn from spec
}

export interface NodeView {
  node: ChainNode;              // spec node verbatim
  state: NodeState;
  depth: number;                // from topoOrder
  windowStartMs: number;
  windowEndMs: number;
  probability: number;          // current, from currentProbabilities() with chosen consensus forecast
  probabilityPrev?: number;     // before the latest resolution (for chips/ghosts)
  resolution?: { seq: number; consensusTimestamp: string; resolution: Resolution; evidence: ResolutionMessage["evidence"] };
  invalidReason?: string;       // from ChainLedger.unresolved
  evidence?: PythEvidence;      // pyth_move nodes only
}

export interface AgentLinkForecastView {
  agentId: string;
  sealed: boolean;              // true until a valid reveal
  commitSeq: number;
  commitHash: string;
  revealSeq?: number;
  pGivenParent?: number;        // undefined while sealed
  pGivenNotParent?: number;
  pRoot?: number;               // root node only
  rationale?: string;
  score?: { logScore: number; skill: number; gradeSeq: number }; // from GradeMessage.links
}

export interface LinkView {
  childId: string;
  parentId: string;
  linkType: string;
  consensus: { pGivenParent: number; pGivenNotParent: number; informativeness: number };
  baseline?: { pGivenParent: number; pGivenNotParent: number; source: BaselineSource };
  agents: AgentLinkForecastView[];
  gradable: boolean;            // false if parent invalid
}

export interface ChainView {
  spec: ChainSpec;
  specHash: string;
  topicId: string;
  registerSeq: number;
  headSeq: number;              // latest seq applied
  atSeq: number;                // replay position (== headSeq when live)
  status: "upcoming" | "sealing" | "live" | "revealing" | "graded";
  commitDeadlineMs: number;
  consensusSource: ConsensusSource;
  consensusForecast: ChainForecast | null;   // desk forecast or revealed mean; null if none published
  nodes: NodeView[];            // topo order
  links: LinkView[];
  rootAgents: AgentLinkForecastView[];       // P(root) per agent
  outcomes: Outcomes;
  committedAgents: number;
  revealedAgents: number;
  scores?: (ChainScore & { skills: LinkSkill[]; gradeSeq: number; rewardUnits: string; payoutId?: string })[];
  rejected: ChainLedger["rejected"];
}

export interface ChainSummary {
  id: string; title: string; topicId: string; specHash: string;
  status: ChainView["status"];
  nodes: { id: string; state: NodeState }[];
  committed: number; expectedAgents: number;
  nextEvent?: { label: string; atMs: number };
  rootP?: number;
  kind: "macro" | "hourly";
}
```

**Consensus source.** Before reveal, individual agent tables are sealed and *cannot* be shown. The live probabilities shown before reveal come from the **desk's working forecast** (`consensusSource: "desk"`), which the trading agent publishes with its decisions. After reveal, `revealed_mean` is available. It is the mean in log-odds space of the revealed `pGivenParent` / `pGivenNotParent` / `root.p` values, clamped with `EPS`. Always label which source is shown. **Backend dependency:** the desk must publish its working `ChainForecast` (HCS or API). If it does not, the pre-reveal stage shows spec, windows and outcomes only, the tiles show `SEALED` instead of a percentage, and The Topple still plays without probability rolls.

```ts
// Agents
export type AgentRole = "policy" | "rates" | "fx" | "crypto" | "critic" | "resolver" | "desk" | "buyer";
export interface AgentSummary {
  agentId: string; role: AgentRole; displayName: string;
  hcs14Id?: string; hederaAccount: string; payee?: { address: `0x${string}`; registered: boolean };
  skill: number; skillInterval: [number, number]; nodeSkill: number; transmissionSkill: number;
  nEff: number; linksGraded: number; linkTypes: string[];
  skillSeries: number[]; lastCommit?: { chainId: string; seq: number; at: number };
  paidUnits: string; heldUnits: string;
}
export interface SkillCell { linkType: string; chainId: string; atMs: number; skill: number | null; void?: boolean; agentP?: number; baselineP?: number; outcome?: boolean; logScore?: number; gradeSeq?: number }
export interface LinkTypeRow { linkType: string; group: "node" | "transmission"; nEff: number; shrunkSkill: number }
export interface HeatmapColumn { chainId: string; label: string; atMs: number }
export interface CalibrationBin { lo: number; hi: number; meanForecast: number; observed: number; count: number; ci90: [number, number] }
export interface CalibrationStats { brier: number; meanLogScore: number; sharpness: number; n: number }
export interface CommitRevealRow {
  chainId: string; commitSeq: number; commitHash: string; committedAt: number;
  revealSeq?: number; verified: "ok" | "mismatch" | "unrevealed" | "pending";
  linksScored: number; logScore?: number; skill?: number; rewardUnits?: string; payout?: { id: string; status: PayoutStatus };
}
export interface AgentProfile extends AgentSummary {
  heatmap: { rows: LinkTypeRow[]; columns: HeatmapColumn[]; cells: SkillCell[] };
  calibration: { bins: CalibrationBin[]; stats: CalibrationStats };
  history: CommitRevealRow[];
  rationales: { chainId: string; nodeId: string; text: string; revealSeq: number }[];
}
export interface SkillPoint { agentId: string; nodeSkill: number; transmissionSkill: number; ellipse: { rx: number; ry: number }; nEff: number }
export interface LeaderboardRow extends AgentSummary { rank: number; rankDelta: number; bestLinkType?: { linkType: string; skill: number } }

// Treasury (Base Sepolia; amounts are base-unit strings, USDC 6dp)
export type PayoutStatus = "allowed_paid" | "held_timelock" | "held_review" | "releasable" | "cancelled" | "rejected";
export type RejectReason =
  | { kind: "NotPayee"; payee: string }
  | { kind: "OverPayoutCap"; amount: string; cap: string }
  | { kind: "OverEpochCap"; wouldBe: string; cap: string }
  | { kind: "AlreadyPaid"; gradeId: string }
  | { kind: "EarlyApproval"; releaseAt: number }
  | { kind: "RoleDenied"; caller: string; attempted: string }   // e.g. agent tried grantRole(self)
  | { kind: "Other"; message: string };
export interface PayoutRequest {
  id: string;                         // bloxchain tx/request id
  gradeId: `0x${string}`;             // PayoutVault.gradeId(hcsTopicId, hcsSequenceNumber)
  hcsTopicId: string; hcsSequenceNumber: number;
  agentId?: string; payee: `0x${string}`; payeeRegistered: boolean;
  amountUnits: string;
  reason: "price_resolved_link" | "judgment_resolution";
  status: PayoutStatus;
  requestedAt: number; releaseAt: number;     // ms
  requestedBy: `0x${string}`;
  txs: { request?: `0x${string}`; approve?: `0x${string}`; cancel?: `0x${string}`; payout?: `0x${string}` };
  reject?: RejectReason;
}
export interface GovernanceEvent {
  id: string; atMs: number; block: number;
  kind: "request" | "approve" | "cancel" | "payout" | "revert" | "role_change";
  status: PayoutStatus | "info";
  summary: string; txHash: `0x${string}`; actor: `0x${string}`; actorRole?: RoleName;
  payoutId?: string; reject?: RejectReason;
}
export type RoleName = "owner" | "recovery" | "broadcaster" | "settler" | "approver";
export interface RoleAssignment { role: RoleName; address: `0x${string}`; cold: boolean; can: string[] }
export interface VaultState {
  account: `0x${string}`; vault: `0x${string}`; token: `0x${string}`;
  balanceUnits: string; perPayoutCapUnits: string; epochCapUnits: string;
  epochLengthSec: number; genesisSec: number; currentEpoch: number; paidInEpochUnits: string;
  timelockSec: number; instantPathConfigured: false;
  payees: { address: `0x${string}`; agentId?: string }[];
  lastIndexedBlock: number;
}
export interface PolicyRow { action: string; expected: "allowed" | "held" | "reverts"; exampleTx?: `0x${string}` }

// Trades (Hedera)
export type DecisionAction = "open" | "resize" | "hedge" | "close" | "abstain";
export type DecisionStatus = "executed" | "awaiting_cosign" | "blocked" | "abstained";
export interface GuardrailCheck { name: "size_cap" | "token_allowlist" | "slippage" | "kill_switch" | "cosign_threshold"; passed: boolean; value?: string; limit?: string }
export interface TradeDecision {
  id: string; chainId: string; atMs: number;
  trigger: { kind: "pre_event" } | { kind: "node_resolved"; nodeId: string; seq: number; happened: boolean } | { kind: "schedule" };
  action: DecisionAction; pair: "HBAR/USDC";
  sizeDeltaUsd?: number; positionAfterUsd?: number;
  modelP: number; marketP: number; edgeBps: number; feesBps: number; bufferBps: number;
  reasoning: string;                  // shown verbatim
  guardrails: GuardrailCheck[];
  status: DecisionStatus;
  hedera?: { txId?: string; scheduleId?: string; consensusTimestamp?: string };
  hcsSeq?: number;                    // if the decision is logged on HCS
}
export interface DeskPosition { pair: "HBAR/USDC"; sizeUsd: number; avgEntry: number; markPrice: number; unrealisedPnlUsd: number; realisedPnlUsd: number; killSwitch: "armed" | "tripped" }

// Prices
export interface TickerQuote { symbol: string; feedId: string; price: number; conf: number; publishTime: number; change24hPct?: number; changeAbs?: number }
```

### 9.3 API routes (Next route handlers; all GET, JSON)

| Route | Returns | Source |
|---|---|---|
| `/api/chains` | `ChainSummary[]` | Registry of chain topics → `readTopic` + `buildLedger` per topic (cache 5s) |
| `/api/chains/[id]` | `ChainView` at head | Ledger + grade messages + desk forecast + baseline |
| `/api/chains/[id]/records` | `TopicRecordView[]` + raw `TopicRecord[]` | For the replay and timeline |
| `/api/chains/[id]/state?at=seq` | `ChainView` at seq | Fallback replay (see the §9.1 note) |
| `/api/agents`, `/api/agents/[id]` | `AgentSummary[]`, `AgentProfile` | Aggregated GradeMessages |
| `/api/leaderboard?range=all\|7d&linkType=` | `{ rows: LeaderboardRow[]; points: SkillPoint[] }` | Same |
| `/api/treasury` | `{ vault: VaultState; pending: PayoutRequest[]; events: GovernanceEvent[]; roles: RoleAssignment[]; policy: PolicyRow[] }` | viem reads + logs on Base Sepolia |
| `/api/trades?chain=` | `{ position: DeskPosition; decisions: TradeDecision[] }` | Desk agent store / HCS |
| `/api/prices` | `TickerQuote[]` | Pyth Hermes (server-side, uses `PYTH_API_KEY`; never expose the key to the client) |
| `/api/stream?chain=` | **SSE** | See below |

SSE event union (`lib/stream.ts`):
```ts
type StreamEvent =
  | { type: "hcs"; chainId: string; record: TopicRecordView }
  | { type: "price"; quote: TickerQuote }
  | { type: "decision"; decision: TradeDecision }
  | { type: "treasury"; event: GovernanceEvent }
  | { type: "heartbeat"; mirrorLagMs: number; headSeq: number; baseBlock: number };
```
The client applies `hcs` events by appending to the records query and re-deriving `ChainView`. Resolution and reveal records also enqueue a Topple or Unseal in the sequencer.

### 9.4 Explorer links (`lib/explorers.ts`)
```ts
const HEDERA_NET = process.env.NEXT_PUBLIC_HEDERA_NETWORK ?? "testnet";
export const hashscan = {
  topic: (id: string) => `https://hashscan.io/${HEDERA_NET}/topic/${id}`,
  tx: (consensusTimestamp: string) => `https://hashscan.io/${HEDERA_NET}/transaction/${consensusTimestamp}`,
  account: (id: string) => `https://hashscan.io/${HEDERA_NET}/account/${id}`,
  schedule: (id: string) => `https://hashscan.io/${HEDERA_NET}/schedule/${id}`,
};
export const basescan = {
  tx: (h: string) => `https://sepolia.basescan.org/tx/${h}`,
  address: (a: string) => `https://sepolia.basescan.org/address/${a}`,
};
```
Check the HashScan per-message deep-link format against a real topic before the demo. The transaction-by-consensus-timestamp link is the safe default for `HcsChip`.

### 9.5 Formatting (`lib/format.ts`)
- `fmtProb(p)`: tiles show `63%`. Tables show `0.63`. Use `<1%` or `>99%` at the extremes, never `0%` or `100%` for unresolved forecasts.
- `fmtPp(d)`: `+22pp` or `−4pp`, using a real minus sign (U+2212).
- `fmtLog(x)`: `−0.462`. `fmtSkill(x)`: `+0.118`.
- `fmtUnits(units, 6)`: `12.50 USDC`, with thousands separators.
- `fmtHash(h)`: `9f3a…c21e`.
- `fmtTime`: `19:42Z` in-chain (UTC everywhere; macro events are in ET, so show `2:00pm ET` only in titles). Relative times (`12s ago`) only in the timeline, with the absolute time in a tooltip.

---

## 10. Copy voice
- Wire-service plain. Short declaratives, no hype words ("revolutionary", "AI-powered").
- Say *dependency*, not *cause* (idea.md §11). Lane labels read "IF US2Y UP" and "IF NOT", never "CAUSES".
- Name the proof: "Sealed at HCS #12, before the 18:30Z deadline." This is better than "Verified on-chain!".
- Abstains are a feature: "Abstained: upstream miss removed the edge."
- State the honest limits on the leaderboard and agent pages, in a small `fg-400` notes panel: shrinkage, n_eff, and that the relayer is trusted for amounts.

---

## 11. Accessibility
- **Contrast:** every text token used for essential text meets AA on every surface (`fg-400` is at least 5.5:1; see `design-research.md` §4). `fg-500` is reserved for decoration, axis ticks and disabled text. Semantic colours on ink are at least 6.3:1. Ink text on the yes, no and amber fills is at least 7:1.
- **Colour is never the only signal:** outcomes always carry text (`HAPPENED`, `DID NOT HAPPEN`, `VOID`). Direction uses ▲/▼ glyphs plus signs. The heatmap tooltip gives the numeric value, and void cells use a hatch pattern plus `⊘`. The YES teal and NO coral differ in lightness as well as hue, which makes them distinguishable under deuteranopia and protanopia. Check this with a simulator before the demo.
- **Reduced motion** (`useReducedMotion()` plus a CSS media query):
  - The Topple is replaced by a 200ms crossfade between tile states. The tile does not rotate. A static resolved plate appears.
  - The pulse is replaced by an instant lane highlight. NumberRoll does an instant swap with a tint flash, and the DeltaChip still shows.
  - Breathing dots become static. Shimmer becomes a static skeleton. The grain overlay stays (it is static). The scanline is removed.
  - Replay autoplay on the landing page is **off** under reduced motion: show the final state with a Play button.
- **Keyboard:**
  - Every interactive element shows `ring-focus`.
  - The chain stage is a `role="group"` with `aria-label="Chain FOMC-2026-12, 4 nodes"`. Tiles are `button`s with `aria-label="US2Y up at least 5bp, window 19:00 to 20:00 UTC, resolved: happened, HCS 37"`. Arrow keys move between tiles.
  - Replay shortcuts are listed in a `?` dialog.
- **Screen readers:**
  - A visually hidden `aria-live="polite"` region announces resolutions and propagation in one sentence: "DXY resolved yes. HBAR probability now 63 percent, up 22 points." It is throttled to one announcement per 3s.
  - Tables use real `<table>` markup with `scope` headers. Charts carry `<title>`/`<desc>` and a "View as table" toggle (SkillHeatmap, CalibrationPlot, SkillScatter).
- **Targets:** at least 32px hit area on dense rows, 44px on touch.
- **Tooltips** open on focus as well as hover (Radix Tooltip with delay 200ms). Their content is also reachable without hover (inspector panels).

---

## 12. Responsive behaviour

| Breakpoint | Layout |
|---|---|
| ≥1440 | As wireframed, 12 columns, max 1440 |
| 1280–1439 | Same. The chain stage compresses the rail minimum width from 200 to 160. |
| 1024–1279 | `/chains/[id]` bottom panels: the inspector takes the full width, and the timeline and desk sit side by side below it. The landing hero stacks. |
| 768–1023 | Tiles drop to `md` 96×192. The nav collapses into a `MENU` button that opens a sheet. The ticker shows 3 items. Leaderboard table columns NODE and TRANS. collapse into one `N / T` column. |
| <768 | **The chain stage goes vertical**: tiles stack top to bottom, rails become vertical between them (lanes side by side). The topple rotates the tile toward the bottom (rotate 90° about the bottom-left corner, toward the next tile below). The WindowRuler becomes a left gutter. Panels become tabs (`INSPECT · HCS · DESK`). Tables become stacked "row cards" (2-column key/value). Hide the SkillScatter quadrant labels and keep the axis labels. |

- Container queries (`@container`) are used for panels, so the same component works in the landing compact slots and in full pages.
- Hero tile sizes use `clamp()`, so the 4-node FOMC chain always fits without horizontal scroll at ≥1024. If chains have more than 6 nodes, the stage scrolls horizontally with edge fade masks and snap points per tile.

---

## 13. Don'ts
1. **No default shadcn/ui look.** That means no `zinc` palette, no `rounded-xl` cards with `shadow-sm`, and no default `Card / CardHeader / CardTitle` stacks. Radix primitives are fine. The default styling is not.
2. **No purple-to-blue gradients**, glassmorphism blobs, aurora backgrounds, or "AI sparkle" iconography. The only gradients are the grid mask, the pulse trail and the evidence confidence band.
3. **No emoji** in UI, copy, status or logs. Use SVG glyphs (lucide plus custom).
4. **No React Flow default canvas** (dotted background, bezier "workflow" edges, node handles). The chain is laid out by time, not by drag.
5. **No pie or donut charts, 3D, or gauge clutter.** The only arc allowed is the CountdownRing.
6. **No fake liveness.** Never animate numbers that did not change, never call a replay "live", and never invent tx hashes in demo data. Fixtures must be real recorded topic records and labelled as such.
7. **No colour-only status.** No red/green pair without text.
8. **No centred marketing layouts** on the landing page. Keep editorial left alignment and a strong grid.
9. **No bold-everything.** The max weight is 600 (mono labels). Headlines are 400 serif.
10. **No spinner-only loading.** Use structural skeletons matching the final layout. A spinner is allowed only inside buttons.
11. **No modal for primary content.** Inspectors are panels. Dialogs are only for Verify, ⌘K and the mobile menu.
12. **No ambiguous probabilities.** Always say *which* probability: `P(DXY up | US2Y up)` in tooltips and inspector headers.
13. **No "Connect wallet" button.** This is an observatory. The dashboard never signs.

---

## 14. Build order and demo acceptance

1. Tokens, fonts, shell (TopBar, TickerTape with real Pyth, ProofFooter).
2. `DominoTile` + `PipFace` + `NumberRoll` in isolation (a `/dev/tiles` route showing every state and phase).
3. `DominoChain` static layout from `specs/chains/fomc-2026-12.json` + `LinkRail` + `WindowRuler`.
4. `useToppleSequencer` + The Topple on fixture records. **Acceptance:** a YES resolution topples, the pulse reaches HBAR, every downstream number rolls, chips appear, and the desk card appears. It works at 60fps on a 2020 MacBook Air (no layout thrash: transforms and opacity only).
5. `ReplayScrubber` folding `buildLedger` over records.
6. `/chains/[id]` panels: HcsTimeline, LinkInspector (sealed → unseal), PythEvidence, AgentChainScoreTable.
7. `/treasury` with real Base Sepolia reads: the allowed, rejected (NotPayee), early-approve revert, held and cancel rows, each with BaseScan links. This covers the Bloxchain video script.
8. `/trades`, `/agents`, `/agents/[id]`, `/leaderboard`.
9. Landing page assembled from the parts above.
10. Accessibility pass (reduced motion, keyboard, live region) and responsive pass.

**Demo checklist (both videos):**
- [ ] Landing hero plays the FOMC replay, labelled.
- [ ] `/chains/fomc-2026-12` shows sealed commits with hashes before reveal.
- [ ] A resolution triggers The Topple, the propagation and a desk re-decision with a HashScan link.
- [ ] A co-sign card shows a schedule id and a countdown.
- [ ] The reveal unseals with a sha256 match. The Verify drawer reproduces the hash in the browser.
- [ ] The leaderboard scatter separates node skill from transmission skill.
- [ ] Treasury shows allowed, held (countdown), rejected (custom error), early approval reverted, and the agent's self-grant reverted, each with a tx link.
