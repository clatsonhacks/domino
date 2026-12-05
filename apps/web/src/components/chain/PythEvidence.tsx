import { scaleLinear } from "@visx/scale";
import { fmtPrice, fmtTime } from "@/lib/format";
import { sourceRule, sourceSymbol } from "@/lib/derive";
import type { NodeView } from "@/lib/types";
import { HashChip } from "../proof/HashChip";
import { StatusTag } from "../primitives/StatusTag";

/**
 * Evidence for a resolved price node: the start and end Pyth prints the resolver used,
 * the threshold band drawn from the pre-registered spec, and the resolver's own detail line.
 */
export function PythEvidence({ node, width = 360 }: { node: NodeView; width?: number }) {
  const src = node.source;
  const ev = node.evidence ?? [];
  const start = ev[0];
  const end = ev[1] ?? ev[0];
  const sym = sourceSymbol(src);
  const ws = Date.parse(node.window.start);
  const we = Date.parse(node.window.end);

  if (src.kind !== "pyth_move") {
    return (
      <div className="flex flex-col gap-2">
        <p className="body-sm text-fg-300">
          {src.kind === "kalshi_shift" ? `Kalshi market ${src.marketTicker}` : src.kind === "release_value" ? `Release: ${src.series}` : `Judgment: ${src.question}`} · rule {sourceRule(src)}
        </p>
        {node.detail && <p className="data-sm text-fg-100">{node.detail}</p>}
      </div>
    );
  }

  if (!start || !end) {
    return (
      <div className="flex flex-col gap-2">
        <p className="body-sm text-fg-300">
          {sym} {sourceRule(src)} between {fmtTime(ws)} and {fmtTime(we)}. Prints are pinned here when the resolver posts them.
        </p>
        <p className="micro text-fg-400">feed {src.feedId.slice(0, 10)}… · max confidence {(src.maxConfidenceRatio * 100).toFixed(2)}% of price</p>
      </div>
    );
  }

  const h = 140;
  const padL = 8;
  const padR = 8;
  const t0 = Math.min(ws, start.publishTime * 1000);
  const t1 = Math.max(we, end.publishTime * 1000);
  const span = t1 - t0 || 1;
  const x = scaleLinear({ domain: [t0 - span * 0.15, t1 + span * 0.15], range: [padL, width - padR] });
  const t = src.threshold;
  const target =
    t.unit === "abs" ? start.price + (src.direction === "up" ? t.value : -t.value) : t.unit === "pct" ? start.price * (1 + ((src.direction === "up" ? 1 : -1) * t.value) / 100) : undefined;
  const vals = [start.price, end.price, ...(target !== undefined ? [target] : [])];
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = (hi - lo) * 0.25 || start.price * 0.001;
  const y = scaleLinear({ domain: [lo - pad, hi + pad], range: [h - 22, 12] });
  const happened = node.status === "resolved" ? node.outcome : undefined;
  const bandTop = target !== undefined ? (src.direction === "up" ? y(hi + pad) : y(target)) : 0;
  const bandBottom = target !== undefined ? (src.direction === "up" ? y(target) : y(lo - pad)) : 0;

  return (
    <div className="flex flex-col gap-2">
      <svg width="100%" viewBox={`0 0 ${width} ${h}`} role="img" aria-label={`${sym} start ${fmtPrice(start.price)}, end ${fmtPrice(end.price)}`}>
        <title>{`Pyth prints for ${sym}`}</title>
        <rect x={x(ws)} width={Math.max(1, x(we) - x(ws))} y={8} height={h - 26} fill="#ffffff06" />
        {target !== undefined && <rect x={padL} width={width - padL - padR} y={bandTop} height={Math.max(0, bandBottom - bandTop)} fill={happened ? "#36d6b014" : "#ffb22410"} />}
        {target !== undefined && <line x1={padL} x2={width - padR} y1={y(target)} y2={y(target)} stroke="var(--color-fg-400)" strokeDasharray="4 4" />}
        {target !== undefined && (
          <text x={width - padR} y={y(target) - 4} textAnchor="end" fill="var(--color-fg-400)" style={{ font: "10px var(--font-mono)" }}>
            threshold {fmtPrice(target)}
          </text>
        )}
        <line x1={x(start.publishTime * 1000)} y1={y(start.price)} x2={x(end.publishTime * 1000)} y2={y(end.price)} stroke="var(--color-bone-400)" strokeWidth={1.25} />
        {[start, end].map((p, i) => (
          <g key={i}>
            <circle cx={x(p.publishTime * 1000)} cy={y(p.price)} r={5} fill="none" stroke={i ? (happened ? "var(--color-yes-400)" : happened === false ? "var(--color-no-400)" : "var(--color-amber-400)") : "var(--color-fg-300)"} strokeWidth={1.5} />
            <circle cx={x(p.publishTime * 1000)} cy={y(p.price)} r={2} fill="var(--color-fg-100)" />
          </g>
        ))}
        <text x={x(ws)} y={h - 6} fill="var(--color-fg-400)" style={{ font: "10px var(--font-mono)" }}>
          {fmtTime(ws)}
        </text>
        <text x={x(we)} y={h - 6} textAnchor="end" fill="var(--color-fg-400)" style={{ font: "10px var(--font-mono)" }}>
          {fmtTime(we)}
        </text>
      </svg>
      <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1 data-sm">
        <dt className="slug text-fg-400">START</dt>
        <dd className="text-fg-100">
          {fmtPrice(start.price)} <span className="text-fg-400">@{fmtTime(start.publishTime * 1000, true)}</span>
        </dd>
        <dd>
          <HashChip hash={start.updateHash} label="update" />
        </dd>
        <dt className="slug text-fg-400">END</dt>
        <dd className="text-fg-100">
          {fmtPrice(end.price)} <span className="text-fg-400">@{fmtTime(end.publishTime * 1000, true)}</span>
        </dd>
        <dd>
          <HashChip hash={end.updateHash} label="update" />
        </dd>
      </dl>
      {node.detail && (
        <p className="flex flex-wrap items-center gap-2 data-sm text-fg-300">
          {node.detail} →
          {node.status === "resolved" ? (
            <StatusTag tone={node.outcome ? "yes" : "no"} filled>
              {node.outcome ? "HAPPENED" : "DID NOT HAPPEN"}
            </StatusTag>
          ) : (
            <StatusTag tone={node.status === "invalid" ? "void" : "review"} filled>
              {node.status === "invalid" ? "VOID" : "IN REVIEW"}
            </StatusTag>
          )}
        </p>
      )}
      <p className="micro text-fg-400">source {start.source} · rule {sourceRule(src)} over the pre-registered window</p>
    </div>
  );
}
