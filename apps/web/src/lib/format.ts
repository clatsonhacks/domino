/** Formatting rules (design-spec §9.5). Minus signs are U+2212. */
export const MINUS = "−";

const sign = (x: number) => (x > 0 ? "+" : x < 0 ? MINUS : "±");

/** Tile style: 63%. Unresolved forecasts never show 0% or 100%. */
export function fmtPct(p: number | undefined | null, opts: { resolved?: boolean } = {}): string {
  if (p === undefined || p === null || !Number.isFinite(p)) return "—";
  const v = p * 100;
  if (!opts.resolved) {
    if (v < 1) return "<1%";
    if (v > 99) return ">99%";
  }
  return `${Math.round(v)}%`;
}

/** Table style: 0.63. */
export function fmtProb(p: number | undefined | null, digits = 2): string {
  if (p === undefined || p === null || !Number.isFinite(p)) return "—";
  return p.toFixed(digits);
}

/** Percentage-point delta: +22pp / −4pp. */
export function fmtPp(d: number): string {
  const pp = Math.round(d * 100);
  if (pp === 0) return "0pp";
  return `${pp > 0 ? "+" : MINUS}${Math.abs(pp)}pp`;
}

export function fmtSigned(x: number | undefined | null, digits = 3): string {
  if (x === undefined || x === null || !Number.isFinite(x)) return "—";
  const r = Number(x.toFixed(digits));
  if (r === 0) return (0).toFixed(digits);
  return `${sign(r)}${Math.abs(r).toFixed(digits)}`;
}

export const fmtSkill = (x: number | undefined | null) => fmtSigned(x, 3);
export const fmtLog = (x: number | undefined | null) =>
  x === undefined || x === null || !Number.isFinite(x) ? "—" : x < 0 ? `${MINUS}${Math.abs(x).toFixed(3)}` : x.toFixed(3);

/** Base-unit string (bigint-safe) to a decimal string with thousands separators. */
export function fmtUnits(units: string | bigint | undefined | null, decimals = 6, shown = 2): string {
  if (units === undefined || units === null || units === "") return "—";
  let v: bigint;
  try {
    v = typeof units === "bigint" ? units : BigInt(units);
  } catch {
    return "—";
  }
  const neg = v < 0n;
  if (neg) v = -v;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  let frac = (v % base).toString().padStart(decimals, "0").slice(0, shown);
  // round half up on the next digit
  const next = Number((v % base).toString().padStart(decimals, "0")[shown] ?? "0");
  let w = whole;
  if (next >= 5 && shown < decimals) {
    const f = BigInt(frac || "0") + 1n;
    if (f.toString().length > shown) {
      w += 1n;
      frac = "0".repeat(shown);
    } else frac = f.toString().padStart(shown, "0");
  }
  const ws = w.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? MINUS : ""}${ws}${shown > 0 ? `.${frac}` : ""}`;
}

/** Units as a float (for charts and ratios only; never for display of money). */
export function unitsToNumber(units: string | undefined, decimals = 6): number {
  if (!units) return 0;
  try {
    return Number(BigInt(units)) / 10 ** decimals;
  } catch {
    return 0;
  }
}

/** 9f3a…c21e */
export function fmtHash(h: string | undefined | null, head = 4, tail = 4): string {
  if (!h) return "—";
  const s = h.startsWith("0x") ? h.slice(2) : h;
  const pre = h.startsWith("0x") ? "0x" : "";
  if (s.length <= head + tail + 1) return h;
  return `${pre}${s.slice(0, head)}…${s.slice(-tail)}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 19:42Z (UTC). With seconds: 19:42:07Z. */
export function fmtTime(ms: number | string, seconds = false): string {
  const d = new Date(typeof ms === "string" ? Date.parse(ms) : ms);
  if (Number.isNaN(d.getTime())) return "—";
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${seconds ? `:${pad(d.getUTCSeconds())}` : ""}Z`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function fmtDateTime(ms: number | string): string {
  const d = new Date(typeof ms === "string" ? Date.parse(ms) : ms);
  if (Number.isNaN(d.getTime())) return "—";
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${fmtTime(d.getTime())}`;
}

/** 12s ago / 4m ago / 3h ago / 2d ago; future: in 4m. */
export function fmtRelative(ms: number, now: number): string {
  const diff = now - ms;
  const a = Math.abs(diff) / 1000;
  const v = a < 60 ? `${Math.floor(a)}s` : a < 3600 ? `${Math.floor(a / 60)}m` : a < 86400 ? `${Math.floor(a / 3600)}h` : `${Math.floor(a / 86400)}d`;
  return diff >= 0 ? `${v} ago` : `in ${v}`;
}

/** 00:17:42 countdown (clamped at zero). */
export function fmtCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export function fmtDuration(sec: number): string {
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  if (sec < 86400) return `${+(sec / 3600).toFixed(1)}h`;
  return `${+(sec / 86400).toFixed(1)}d`;
}

export function fmtPrice(p: number): string {
  if (!Number.isFinite(p)) return "—";
  const abs = Math.abs(p);
  const digits = abs >= 1000 ? 2 : abs >= 10 ? 3 : abs >= 1 ? 4 : 5;
  return p.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Short symbol for a Pyth symbol: "Crypto.BTC/USD" → "BTC", "InterestRate.US2Y" → "US2Y". */
export function shortSymbol(symbol: string): string {
  const tail = symbol.split(".").pop() ?? symbol;
  if (tail === "USDXY") return "DXY";
  return tail.replace(/\/USD$/, "");
}
