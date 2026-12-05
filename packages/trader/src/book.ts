import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import type { PositionState } from "./policy.js";

/**
 * Position book for HBAR exposure vs a neutral book. Tracks signed HBAR units with average cost,
 * realised P&L for the current UTC day, and scheduled trades awaiting co-sign. Fills are booked at
 * the quoted notional and price (an approximation of the actual fill, which is bounded by
 * amountOutMin).
 */
export const BookState = z.object({
  /** Signed HBAR units relative to neutral. */
  hbar: z.number().default(0),
  /** Average entry price (USD per HBAR) of the open position. */
  avgPrice: z.number().default(0),
  /** UTC day (YYYY-MM-DD) the realised P&L belongs to. */
  day: z.string().default(""),
  realisedTodayUsd: z.number().default(0),
  /** Mark-to-market at the start of the day, so daily P&L counts only today's moves. */
  dayStartUnrealisedUsd: z.number().default(0),
  pending: z
    .array(
      z.object({
        scheduleId: z.string(),
        side: z.enum(["buy", "sell"]),
        notionalUsd: z.number(),
        price: z.number(),
        createdAt: z.string(),
      }),
    )
    .default([]),
  /** Last posted decision fingerprint, to avoid re-posting identical abstentions every tick. */
  lastFingerprint: z.string().optional(),
});
export type BookState = z.infer<typeof BookState>;

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export class Book {
  constructor(public state: BookState = BookState.parse({})) {}

  static async load(path: string): Promise<Book> {
    try {
      return new Book(BookState.parse(JSON.parse(await readFile(path, "utf8"))));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return new Book();
      throw err;
    }
  }

  async save(path: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    await writeFile(tmp, JSON.stringify(this.state, null, 2));
    await rename(tmp, path);
  }

  unrealisedUsd(price: number): number {
    return this.state.hbar * (price - this.state.avgPrice);
  }

  /** Roll the day: realised P&L resets, today's unrealised is measured from the current mark. */
  roll(now: Date, price: number): void {
    const d = dayOf(now);
    if (this.state.day === d) return;
    this.state.day = d;
    this.state.realisedTodayUsd = 0;
    this.state.dayStartUnrealisedUsd = this.unrealisedUsd(price);
  }

  position(now: Date, price: number): PositionState {
    this.roll(now, price);
    const unrealisedToday = this.unrealisedUsd(price) - this.state.dayStartUnrealisedUsd;
    return { exposureUsd: this.state.hbar * price, dailyPnlUsd: this.state.realisedTodayUsd + unrealisedToday };
  }

  /** Book a fill: buy adds HBAR, sell removes it. */
  apply(side: "buy" | "sell", notionalUsd: number, price: number, now: Date): void {
    if (!(price > 0) || !(notionalUsd > 0)) throw new Error("fill needs positive price and notional");
    this.roll(now, price);
    const s = this.state;
    const qty = (side === "buy" ? 1 : -1) * (notionalUsd / price);
    const before = s.hbar;
    const after = before + qty;
    if (before === 0 || Math.sign(before) === Math.sign(qty)) {
      // Opening or adding: weighted average cost.
      s.avgPrice = (Math.abs(before) * s.avgPrice + Math.abs(qty) * price) / Math.abs(after);
    } else {
      // Reducing (and possibly flipping): realise P&L on the closed part.
      const closed = Math.min(Math.abs(qty), Math.abs(before));
      const pnl = closed * (price - s.avgPrice) * Math.sign(before);
      s.realisedTodayUsd += pnl;
      // The realised part was in today's unrealised baseline; remove its share.
      if (before !== 0) s.dayStartUnrealisedUsd *= 1 - closed / Math.abs(before);
      if (Math.abs(qty) > Math.abs(before)) s.avgPrice = price;
      else if (Math.abs(after) < 1e-12) s.avgPrice = 0;
    }
    s.hbar = Math.abs(after) < 1e-12 ? 0 : after;
  }
}
