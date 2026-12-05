"use client";

import { cn } from "@/lib/cn";
import { fmtPrice, shortSymbol } from "@/lib/format";
import { usePythTape } from "@/lib/pyth";
import { Triangle } from "../primitives/Glyphs";
import { NumberRoll } from "../primitives/NumberRoll";
import { Tip } from "../primitives/Tooltip";
import { useFocusSymbols } from "./focus";

/** Static row of Pyth prints for the feeds Domino resolves against. Never auto-scrolls. */
export function TickerTape() {
  const q = usePythTape();
  const focus = useFocusSymbols((s) => s.symbols);
  return (
    <div className="border-b border-line-700 bg-ink-900">
      <div className="mx-auto flex h-7 max-w-[1440px] items-center gap-0 overflow-x-auto px-4 md:px-5 xl:px-8" aria-label="Pyth prices">
        <span className="mr-3 shrink-0 slug text-fg-500">PYTH</span>
        {q.isError && <span className="data-sm text-fg-400">Prices unavailable: {(q.error as Error).message}</span>}
        {!q.data && !q.isError &&
          Array.from({ length: 5 }, (_, i) => (
            <span key={i} className="mr-6 flex shrink-0 items-center gap-2">
              <span className="skeleton h-2 w-10" />
              <span className="skeleton h-2 w-14" />
            </span>
          ))}
        {q.data?.map((t) => {
          const sym = shortSymbol(t.symbol);
          const ch = t.emaPrice ? (t.price / t.emaPrice - 1) * 100 : 0;
          const up = ch >= 0;
          const focused = focus.includes(sym);
          return (
            <Tip key={t.feedId} content={`${t.symbol} · conf ±${fmtPrice(t.conf)} · published ${new Date(t.publishTime * 1000).toISOString().slice(11, 19)}Z · change vs EMA price`}>
              <span tabIndex={0} className={cn("flex shrink-0 items-center gap-2 border-r border-line-700 px-3 data-sm first-of-type:pl-0", focused && "underline decoration-amber-400 underline-offset-[6px]")}>
                <span className="text-fg-400">{sym}</span>
                <NumberRoll value={t.price} format={fmtPrice} className="text-fg-100" />
                <span className={cn("inline-flex items-center gap-0.5", up ? "text-yes-400" : "text-no-400")}>
                  <Triangle dir={up ? "up" : "down"} size={7} />
                  {Math.abs(ch).toFixed(2)}%
                </span>
              </span>
            </Tip>
          );
        })}
      </div>
    </div>
  );
}
