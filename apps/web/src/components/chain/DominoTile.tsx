"use client";

import { AnimatePresence, motion, useAnimate } from "motion/react";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import { NODE_STATE_LABEL, PIP_LAYOUTS, pipsFor, sourceDirection, sourceRule, sourceSymbol, type PipCount } from "@/lib/derive";
import { fmtPct, fmtTime } from "@/lib/format";
import { ease, spring, topple } from "@/lib/motion";
import type { NodeState, NodeView } from "@/lib/types";
import { DeltaChip } from "../primitives/DeltaChip";
import { Triangle } from "../primitives/Glyphs";
import { NumberRoll } from "../primitives/NumberRoll";

/* ------------------------------------------------------------------ */

export function PipFace({ value, size, animate = true }: { value: PipCount; size: number; animate?: boolean }) {
  const cell = size / 3;
  const r = Math.max(1.5, cell * 0.24);
  const pips = PIP_LAYOUTS[value];
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <AnimatePresence initial={false}>
        {pips.map(([c, row], i) => (
          <motion.circle
            key={`${c}-${row}`}
            cx={cell * (c + 0.5)}
            cy={cell * (row + 0.5)}
            r={r}
            fill="var(--color-pip)"
            initial={animate ? { scale: 0 } : false}
            animate={{ scale: 1 }}
            exit={animate ? { scale: 0 } : { opacity: 0 }}
            transition={{ ...spring.settle, delay: animate ? i * 0.06 : 0 }}
            style={{ transformBox: "fill-box", transformOrigin: "center" }}
          />
        ))}
      </AnimatePresence>
    </svg>
  );
}

/* ------------------------------------------------------------------ */

export type TileMotion = "none" | "topple" | "settle";

export interface DominoTileProps {
  node: NodeView;
  state: NodeState;
  width: number;
  probability?: number;
  /** Probability hidden (sealed forecasts, no public consensus yet). */
  sealed?: boolean;
  delta?: { value: number; key: number };
  selected?: boolean;
  dimmed?: boolean;
  now: number;
  resolutionSeq?: number;
  /** "topple" plays the fall/strike when the state becomes resolved; "settle" jumps. */
  motionMode: TileMotion;
  reduceMotion: boolean;
  onSelect?(): void;
  onImpact?(): void;
  tabIndex?: number;
  onKeyDown?(e: React.KeyboardEvent): void;
  buttonRef?: (el: HTMLButtonElement | null) => void;
}

/**
 * The domino. 1:2 bone tile with a spinner bar. Top half: symbol, rule, state slug. Bottom half:
 * pips (round(p·6)) and the probability. Resolved YES topples forward 90° about its bottom-right
 * corner and rests as a HAPPENED plate; NO stays upright with a coral strike.
 */
export function DominoTile(p: DominoTileProps) {
  const { node, state, width: w, now } = p;
  const h = w * 2;
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const lastState = useRef<NodeState | null>(null);
  const fallen = state === "resolved_yes";
  const struck = state === "resolved_no";

  useEffect(() => {
    const prev = lastState.current;
    lastState.current = state;
    const el = scope.current;
    if (!el) return;
    const play = p.motionMode === "topple" && prev !== null && prev !== state;
    if (fallen) {
      if (play && !p.reduceMotion) {
        void (async () => {
          await animate(el, { rotate: -3 }, { duration: topple.anticipateMs / 1000, ease: ease.inOut });
          const impact = setTimeout(() => p.onImpact?.(), topple.fallMs * 0.55);
          await animate(el, { rotate: 90 }, spring.topple);
          clearTimeout(impact);
        })();
      } else {
        void animate(el, { rotate: 90 }, { duration: 0 });
      }
    } else if (struck && play && !p.reduceMotion) {
      void animate(el, { rotate: [0, -3, 1.5, 0] }, { duration: 0.26, ease: ease.inOut });
    } else {
      void animate(el, { rotate: 0 }, { duration: prev === null ? 0 : 0.2 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const sym = sourceSymbol(node.source);
  const dir = sourceDirection(node.source);
  const rule = sourceRule(node.source);
  const start = Date.parse(node.window.start);
  const end = Date.parse(node.window.end);
  const progress = state === "open" && now ? Math.max(0, Math.min(1, (now - start) / (end - start))) : state === "awaiting" ? 1 : 0;
  const pips = p.sealed ? 0 : pipsFor(fallen ? 1 : struck ? 0 : p.probability);
  const fs = Math.round(w * 0.36);
  const small = w < 96;

  const stateSlug =
    state === "scheduled"
      ? `OPENS ${fmtTime(start)}`
      : state === "open"
        ? "LIVE"
        : state === "awaiting"
          ? "RESOLVING…"
          : state === "needs_review"
            ? "IN REVIEW"
            : NODE_STATE_LABEL[state];

  const aria = [
    `${node.label}`,
    `window ${fmtTime(start)} to ${fmtTime(end)} UTC`,
    state === "resolved_yes" ? "resolved: happened" : state === "resolved_no" ? "resolved: did not happen" : NODE_STATE_LABEL[state].toLowerCase(),
    p.resolutionSeq ? `HCS ${p.resolutionSeq}` : "",
    !p.sealed && p.probability !== undefined && !fallen && !struck ? `probability ${fmtPct(p.probability)}` : "",
  ]
    .filter(Boolean)
    .join(", ");

  const plateTone =
    state === "resolved_yes" ? "bg-yes-400" : state === "resolved_no" ? "bg-no-400" : state === "invalid" ? "bg-void-400" : "bg-review-400";

  return (
    <div className="relative" style={{ width: w, height: h }}>
      <motion.div
        ref={scope}
        className="absolute inset-0"
        style={{ transformOrigin: "100% 100%" }}
        initial={false}
      >
        <button
          ref={p.buttonRef}
          type="button"
          onClick={p.onSelect}
          onKeyDown={p.onKeyDown}
          tabIndex={p.tabIndex}
          aria-label={aria}
          aria-pressed={p.selected}
          className={cn(
            "group absolute inset-0 overflow-hidden rounded-[var(--radius-tile)] text-left text-pip transition-[transform,box-shadow,opacity] duration-150",
            state === "scheduled"
              ? "border border-dashed border-bone-400 bg-bone-600/70"
              : "bg-bone-200 shadow-[var(--shadow-tile)]",
            state === "open" && "shadow-[var(--shadow-tile),var(--shadow-glow-amber)]",
            fallen && "shadow-[var(--shadow-tile),var(--shadow-glow-yes)]",
            state === "needs_review" && "outline outline-1 outline-review-400",
            p.selected && "outline outline-2 outline-offset-2 outline-amber-400",
            !fallen && "hover:-translate-y-0.5",
            p.dimmed && "opacity-40",
          )}
        >
          {/* Upright face */}
          <motion.div
            className="absolute inset-0"
            animate={{ opacity: fallen ? 0 : struck ? 0.8 : 1 }}
            transition={{ duration: 0.12, delay: fallen && p.motionMode === "topple" && !p.reduceMotion ? 0.7 : 0 }}
          >
            {/* top half */}
            <div className="absolute inset-x-0 top-0 flex flex-col gap-1" style={{ height: w, padding: small ? 7 : 10 }}>
              <div className="flex items-center gap-1 font-mono font-semibold tracking-[0.06em]" style={{ fontSize: small ? 10 : 12 }}>
                {sym}
                {dir && <Triangle dir={dir} size={small ? 6 : 8} />}
              </div>
              <div className="font-mono leading-tight text-[#2a2c30]" style={{ fontSize: small ? 9 : 11 }}>
                {rule}
                <br />
                {Math.round((end - start) / 60000) < 120 ? `${Math.round((end - start) / 60000)}m` : `${+((end - start) / 3600000).toFixed(1)}h`} window
              </div>
              <div className="mt-auto flex items-center gap-1 font-mono font-medium tracking-[0.08em] text-[#3d3f44]" style={{ fontSize: small ? 8.5 : 9.5 }}>
                {state === "open" && <span className="size-1.5 rounded-full bg-[#b06d00] animate-breathe" aria-hidden />}
                {stateSlug}
              </div>
            </div>
            {/* spinner */}
            <div aria-hidden className="absolute inset-x-2 h-px bg-pip" style={{ top: w }} />
            <div aria-hidden className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brass" style={{ top: w + 0.5, left: w / 2 }} />
            {/* bottom half */}
            <div className="absolute inset-x-0 flex flex-col items-center justify-between" style={{ top: w + 6, height: w - 12 }}>
              <div style={{ marginTop: small ? 2 : 6 }}>
                <PipFace value={pips} size={Math.round(w * 0.42)} animate={!p.reduceMotion} />
              </div>
              <div className="font-display font-medium leading-none tracking-[-0.02em] tnum" style={{ fontSize: fs, marginBottom: small ? 4 : 8 }}>
                {p.sealed ? (
                  <span className="slug text-[#3d3f44]">SEALED</span>
                ) : struck ? (
                  <span className="slug text-[#3d3f44]">0%</span>
                ) : state === "invalid" ? (
                  <span className="slug text-[#3d3f44]">VOID</span>
                ) : p.probability === undefined ? (
                  <span className="text-[#6b6a63]">—</span>
                ) : (
                  <NumberRoll value={p.probability} format={(v) => fmtPct(v)} />
                )}
              </div>
            </div>
            {/* window progress */}
            {(state === "open" || state === "awaiting") && (
              <div aria-hidden className="absolute inset-x-0 bottom-0 h-[3px] bg-[#00000014]">
                <div className="h-full bg-amber-400" style={{ width: `${progress * 100}%` }} />
              </div>
            )}
            {state === "awaiting" && !p.reduceMotion && (
              <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
                <div className="absolute inset-y-0 w-1/3 animate-sweep bg-gradient-to-r from-transparent via-[#ffb22433] to-transparent" />
              </div>
            )}
            {state === "invalid" && <div aria-hidden className="absolute inset-0 hatch-void-strong" />}
            {struck && (
              <svg aria-hidden className="pointer-events-none absolute inset-0" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
                <motion.line
                  x1={w * 0.12}
                  y1={h * 0.88}
                  x2={w * 0.88}
                  y2={h * 0.12}
                  stroke="var(--color-no-400)"
                  strokeWidth={3}
                  strokeLinecap="round"
                  initial={{ pathLength: p.motionMode === "topple" && !p.reduceMotion ? 0 : 1 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: topple.strikeMs / 1000, ease: ease.outExpo }}
                />
              </svg>
            )}
          </motion.div>

          {/* Plates for terminal states */}
          {(struck || state === "invalid" || state === "needs_review") && (
            <div className={cn("absolute inset-x-1.5 bottom-1.5 rounded-[2px] px-1.5 py-0.5 text-center font-mono font-semibold tracking-[0.06em] text-ink-900", plateTone)} style={{ fontSize: small ? 8 : 9.5 }}>
              {NODE_STATE_LABEL[state]}
              {p.resolutionSeq ? ` · #${p.resolutionSeq}` : ""}
            </div>
          )}

          {/* Fallen plate: counter-rotated so it reads horizontally once the tile lies flat */}
          {fallen && (
            <motion.div
              className="absolute flex flex-col justify-center gap-1 px-3"
              style={{ width: h, height: w, left: (w - h) / 2, top: (h - w) / 2, rotate: -90 }}
              initial={{ opacity: p.motionMode === "topple" && !p.reduceMotion ? 0 : 1 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.12, delay: p.motionMode === "topple" && !p.reduceMotion ? 0.72 : 0 }}
            >
              <div className="flex items-center gap-1.5 font-mono font-semibold tracking-[0.06em]" style={{ fontSize: small ? 10 : 12 }}>
                {sym}
                {dir && <Triangle dir={dir} size={small ? 6 : 8} />}
                <span className="font-normal text-[#3d3f44]">{rule}</span>
              </div>
              <div className="self-start rounded-[2px] bg-yes-400 px-1.5 py-0.5 font-mono font-semibold tracking-[0.08em] text-ink-900" style={{ fontSize: small ? 8.5 : 10 }}>
                HAPPENED{p.resolutionSeq ? ` · HCS #${p.resolutionSeq}` : ""}
              </div>
            </motion.div>
          )}
        </button>
      </motion.div>

      {/* Delta chip sits outside the rotating tile so it never rotates */}
      <div className="pointer-events-none absolute z-10" style={{ left: w - 10, top: w + w * 0.62 }}>
        <AnimatePresence>{p.delta && <DeltaChip key={p.delta.key} deltaPp={p.delta.value} />}</AnimatePresence>
      </div>
    </div>
  );
}
