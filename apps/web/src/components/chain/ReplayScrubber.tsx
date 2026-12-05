"use client";

import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { messageTone } from "@/lib/derive";
import { fmtDateTime } from "@/lib/format";
import type { ChainView } from "@/lib/types";
import { LiveDot } from "../primitives/LiveDot";
import { Tip } from "../primitives/Tooltip";

export type Speed = 1 | 2 | 8;

export interface ReplayControl {
  index: number;
  live: boolean;
  playing: boolean;
  speed: Speed;
  /** True while the user drags: animations are skipped. */
  dragging: boolean;
  /** True when the position moved by play/step/live (animations allowed). */
  animate: boolean;
  seek(i: number, opts?: { drag?: boolean }): void;
  step(d: 1 | -1): void;
  togglePlay(): void;
  setSpeed(s: Speed): void;
  goLive(): void;
  endDrag(): void;
}

/**
 * Replay position over the chain's HCS timeline. Follows the head while LIVE; play advances one
 * message per 700ms / speed. Resolutions crossed during play run the full Topple.
 */
export function useReplay(view: ChainView | undefined, opts: { autoplay?: boolean } = {}): ReplayControl {
  const len = view?.timeline.length ?? 0;
  const head = Math.max(0, len - 1);
  const [index, setIndex] = useState(opts.autoplay ? 0 : head);
  const [live, setLive] = useState(!opts.autoplay);
  const [playing, setPlaying] = useState(!!opts.autoplay);
  const [speed, setSpeed] = useState<Speed>(1);
  const [dragging, setDragging] = useState(false);
  const [animate, setAnimate] = useState(false);
  const firstLoad = useRef(true);
  /** Head index when live-follow started: only messages that arrive after it animate. */
  const liveBase = useRef(-1);
  if (live && liveBase.current === -1 && len) liveBase.current = head;

  // Follow the head while live. The first data load jumps without animation.
  useEffect(() => {
    if (!len) return;
    if (live) {
      setAnimate(!firstLoad.current);
      setIndex(head);
    }
    firstLoad.current = false;
  }, [head, len, live]);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setAnimate(true);
      setIndex((i) => {
        if (i >= head) {
          setPlaying(false);
          if (opts.autoplay) {
            // landing loop: hold the final state, then restart
            setTimeout(() => {
              setAnimate(false);
              setIndex(0);
              setPlaying(true);
            }, 5000);
          } else setLive(true);
          return head;
        }
        return i + 1;
      });
    }, 700 / speed);
    return () => clearInterval(t);
  }, [playing, speed, head, opts.autoplay]);

  const seek = useCallback(
    (i: number, o?: { drag?: boolean }) => {
      setLive(false);
      setPlaying(false);
      setAnimate(false);
      if (o?.drag) setDragging(true);
      setIndex(Math.max(0, Math.min(head, i)));
    },
    [head],
  );

  return {
    index: live ? head : Math.min(index, head),
    live,
    playing,
    speed,
    dragging,
    animate: (live ? liveBase.current !== -1 && head > liveBase.current : animate) && !dragging,
    seek,
    step: (d) => {
      setLive(false);
      setPlaying(false);
      setAnimate(d > 0);
      setIndex((i) => Math.max(0, Math.min(head, i + d)));
    },
    togglePlay: () => {
      if (!playing && index >= head) {
        setAnimate(false);
        setIndex(0);
      }
      setLive(false);
      setPlaying((p) => !p);
    },
    setSpeed,
    goLive: () => {
      setPlaying(false);
      setAnimate(false);
      liveBase.current = head;
      setLive(true);
      setIndex(head);
    },
    endDrag: () => setDragging(false),
  };
}

export function ReplayScrubber({ view, ctl, isLiveChain }: { view: ChainView; ctl: ReplayControl; isLiveChain: boolean }) {
  const tl = view.timeline;
  const n = tl.length;
  const trackRef = useRef<HTMLDivElement>(null);
  const cur = tl[ctl.index];
  const rejected = new Set(view.rejected.map((r) => r.sequenceNumber));

  const fromPointer = (clientX: number) => {
    const el = trackRef.current;
    if (!el || n === 0) return 0;
    const r = el.getBoundingClientRect();
    return Math.round(((clientX - r.left) / r.width) * (n - 1));
  };

  if (n === 0) return null;
  const pct = n > 1 ? (ctl.index / (n - 1)) * 100 : 100;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <IconBtn label="Step back one message ([)" onClick={() => ctl.step(-1)}>
            <SkipBack size={14} strokeWidth={1.5} />
          </IconBtn>
          <IconBtn label={ctl.playing ? "Pause replay (Space)" : "Play replay (Space)"} onClick={ctl.togglePlay}>
            {ctl.playing ? <Pause size={14} strokeWidth={1.5} /> : <Play size={14} strokeWidth={1.5} />}
          </IconBtn>
          <IconBtn label="Step forward one message (])" onClick={() => ctl.step(1)}>
            <SkipForward size={14} strokeWidth={1.5} />
          </IconBtn>
        </div>

        <div className="relative min-w-[200px] flex-1">
          <div
            ref={trackRef}
            role="slider"
            tabIndex={0}
            aria-label="Replay position (HCS message)"
            aria-valuemin={1}
            aria-valuemax={tl[n - 1]?.seq ?? n}
            aria-valuenow={cur?.seq ?? 0}
            aria-valuetext={cur ? `HCS message ${cur.seq} of ${tl[n - 1]?.seq}: ${cur.type}` : undefined}
            className="relative h-9 cursor-pointer touch-none select-none"
            onPointerDown={(e) => {
              (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
              ctl.seek(fromPointer(e.clientX), { drag: true });
            }}
            onPointerMove={(e) => {
              if (e.buttons === 1) ctl.seek(fromPointer(e.clientX), { drag: true });
            }}
            onPointerUp={() => ctl.endDrag()}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                e.stopPropagation();
                ctl.step(-1);
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                e.stopPropagation();
                ctl.step(1);
              } else if (e.key === "Home") ctl.seek(0);
              else if (e.key === "End") ctl.goLive();
            }}
          >
            <div className="absolute inset-x-0 top-[13px] h-[3px] rounded-full bg-line-700" />
            <div className="absolute left-0 top-[13px] h-[3px] rounded-full bg-fg-300" style={{ width: `${pct}%` }} />
            {tl.map((t, i) => {
              const left = n > 1 ? (i / (n - 1)) * 100 : 100;
              const rej = rejected.has(t.seq);
              const tall = t.type === "resolution" || t.type === "register";
              return (
                <span
                  key={t.seq}
                  aria-hidden
                  className="absolute -translate-x-1/2"
                  style={{
                    left: `${left}%`,
                    top: tall ? 20 : 22,
                    width: tall ? 2 : 1,
                    height: tall ? 12 : 8,
                    background: rej ? "var(--color-no-400)" : messageTone(t, view.nodes),
                    opacity: i <= ctl.index ? 1 : 0.45,
                  }}
                />
              );
            })}
            <span
              aria-hidden
              className="absolute top-[8px] size-[13px] -translate-x-1/2 rounded-full border-2 border-ink-900 bg-bone-200 shadow-[0_0_0_1px_var(--color-bone-400)]"
              style={{ left: `${pct}%` }}
            />
          </div>
        </div>

        <span className="data-sm text-fg-300 tnum">
          HCS #{cur?.seq ?? 0} <span className="text-fg-500">/</span> {tl[n - 1]?.seq ?? 0}
        </span>

        <div role="radiogroup" aria-label="Replay speed" className="flex items-center">
          {([1, 2, 8] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={ctl.speed === s}
              onClick={() => ctl.setSpeed(s)}
              className={cn("h-7 px-1.5 data-sm", ctl.speed === s ? "text-fg-100 underline decoration-amber-400 underline-offset-4" : "text-fg-400 hover:text-fg-100")}
            >
              {s}×
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={ctl.goLive}
          aria-pressed={ctl.live}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-[2px] border px-2 slug",
            ctl.live ? "border-amber-400 text-amber-400" : "border-line-600 text-fg-400 hover:text-fg-100",
          )}
          title="Jump to the latest message (L)"
        >
          <LiveDot tone={ctl.live && isLiveChain ? "live" : ctl.live ? "ok" : "idle"} />
          {isLiveChain ? "LIVE" : "HEAD"}
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 micro text-fg-400">
        <span>
          {ctl.live
            ? `State folded from HCS messages 1–${cur?.seq ?? 0} of topic ${view.topicId}, following the head.`
            : `REPLAY · state rebuilt as of HCS #${cur?.seq ?? 0}${cur ? ` (${fmtDateTime(cur.tsMs)})` : ""}. Nothing shown is ahead of that message.`}
        </span>
        <span className="flex items-center gap-3">
          {(["register", "commit", "reveal", "resolution", "grade", "payout"] as const).map((t) => (
            <span key={t} className="inline-flex items-center gap-1">
              <span aria-hidden className="inline-block h-2 w-[2px]" style={{ background: messageTone({ type: t, seq: 0, ts: "", tsMs: 0, payer: "", summary: "" }) }} />
              {t}
            </span>
          ))}
          {view.rejected.length > 0 && (
            <span className="inline-flex items-center gap-1 text-no-400">
              <span aria-hidden className="inline-block h-2 w-[2px] bg-no-400" />
              rejected
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

function IconBtn({ label, onClick, children }: { label: string; onClick(): void; children: React.ReactNode }) {
  return (
    <Tip content={label}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className="grid size-8 place-items-center rounded-[var(--radius-sm)] border border-line-600 text-fg-300 hover:border-fg-500 hover:bg-ink-800 hover:text-fg-100"
      >
        {children}
      </button>
    </Tip>
  );
}
