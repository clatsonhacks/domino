"use client";

import { scaleLinear } from "@visx/scale";
import Link from "next/link";
import { useState } from "react";
import { agentHue } from "@/lib/avatar";
import { splitSkill } from "@/lib/derive";
import { fmtSkill } from "@/lib/format";
import type { AgentSummary } from "@/lib/types";
import { AgentAvatar } from "./AgentAvatar";

/**
 * Node skill (x, "is A likely?") vs transmission skill (y, "if A, how likely is B?"),
 * mean per scored link. Axes centred on the baseline (0). Ellipses ∝ 1/√n.
 */
export function SkillScatter({ agents, compact = false }: { agents: AgentSummary[]; compact?: boolean }) {
  const [asTable, setAsTable] = useState(false);
  const pts = agents.map((a) => {
    const s = splitSkill(a.byLinkType);
    return { a, x: s.node.mean, y: s.transmission.mean, nx: s.node.n, ny: s.transmission.n };
  });
  const W = compact ? 480 : 560;
  const H = compact ? 300 : 420;
  const m = 32;
  const ext = Math.max(0.05, ...pts.flatMap((p) => [Math.abs(p.x), Math.abs(p.y)])) * 1.25;
  const x = scaleLinear({ domain: [-ext, ext], range: [m, W - m] });
  const y = scaleLinear({ domain: [-ext, ext], range: [H - m, m] });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-end">
        <button type="button" onClick={() => setAsTable((v) => !v)} className="slug text-fg-400 hover:text-fg-100" aria-pressed={asTable}>
          {asTable ? "View as chart" : "View as table"}
        </button>
      </div>
      {asTable ? (
        <table className="w-full">
          <thead>
            <tr className="border-b border-line-700 text-left slug text-fg-400">
              <th scope="col" className="py-2 font-medium">Agent</th>
              <th scope="col" className="text-right font-medium">Node skill / link</th>
              <th scope="col" className="text-right font-medium">Transmission skill / link</th>
            </tr>
          </thead>
          <tbody>
            {pts.map((p) => (
              <tr key={p.a.agentId} className="h-8 border-b border-line-700 data-sm">
                <th scope="row" className="text-left font-normal text-fg-100">{p.a.name}</th>
                <td className="text-right text-fg-300">{fmtSkill(p.x)} (n={p.nx})</td>
                <td className="text-right text-fg-300">{fmtSkill(p.y)} (n={p.ny})</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="mx-auto block" style={{ maxWidth: W * 1.35 }} role="img" aria-labelledby="scatter-title scatter-desc">
          <title id="scatter-title">Node skill vs transmission skill</title>
          <desc id="scatter-desc">Each agent is a point: x is mean skill per root-node link, y is mean skill per transmission link. Zero is the baseline.</desc>
          <rect x={x(0)} y={m} width={W - m - x(0)} height={y(0) - m} fill="#36d6b008" />
          <rect x={m} y={y(0)} width={x(0) - m} height={H - m - y(0)} fill="#ff6b5708" />
          <line x1={m} x2={W - m} y1={y(0)} y2={y(0)} stroke="var(--color-line-600)" />
          <line x1={x(0)} x2={x(0)} y1={m} y2={H - m} stroke="var(--color-line-600)" />
          {!compact && (
            <g style={{ font: "500 10px var(--font-mono)", letterSpacing: "0.08em" }} fill="var(--color-fg-500)">
              <text x={W - m - 4} y={m + 12} textAnchor="end">READS EVENTS AND LINKS</text>
              <text x={m + 4} y={m + 12}>READS LINKS ONLY</text>
              <text x={W - m - 4} y={H - m - 6} textAnchor="end">READS EVENTS ONLY</text>
              <text x={m + 4} y={H - m - 6}>BELOW BASELINE</text>
            </g>
          )}
          <text x={W - m} y={y(0) - 6} textAnchor="end" fill="var(--color-fg-400)" style={{ font: "10px var(--font-mono)" }}>NODE SKILL →</text>
          <text x={x(0) + 6} y={m - 8} fill="var(--color-fg-400)" style={{ font: "10px var(--font-mono)" }}>↑ TRANSMISSION SKILL</text>
          {[-ext / 1.25, ext / 1.25].map((v) => (
            <g key={v} fill="var(--color-fg-500)" style={{ font: "10px var(--font-mono)" }}>
              <text x={x(v)} y={y(0) + 14} textAnchor="middle">{fmtSkill(v)}</text>
              <text x={x(0) - 6} y={y(v) + 3} textAnchor="end">{fmtSkill(v)}</text>
            </g>
          ))}
          {pts.map((p, i) => {
            const hue = agentHue(p.a.agentId);
            // Labels sit above the tile; flip below when an earlier point is too close.
            const crowded = pts.slice(0, i).some((q) => Math.abs(x(q.x) - x(p.x)) < 48 && Math.abs(y(q.y) - y(p.y)) < 26);
            const rx = Math.min(60, 18 / Math.sqrt(Math.max(1, p.nx)) * (W / 200));
            const ry = Math.min(60, 18 / Math.sqrt(Math.max(1, p.ny)) * (H / 200));
            return (
              <Link key={p.a.agentId} href={`/agents/${p.a.agentId}`} aria-label={`${p.a.name}: node ${fmtSkill(p.x)}, transmission ${fmtSkill(p.y)}`}>
                <g transform={`translate(${x(p.x)},${y(p.y)})`} className="cursor-pointer">
                  <ellipse rx={rx} ry={ry} fill={hue} fillOpacity={0.15} stroke={hue} strokeOpacity={0.4} />
                  <foreignObject x={-14} y={-7} width={28} height={14}>
                    <AgentAvatar agentId={p.a.agentId} size={28} />
                  </foreignObject>
                  <text y={crowded ? 20 : -12} textAnchor="middle" fill="var(--color-fg-100)" style={{ font: "11px var(--font-mono)" }}>
                    {p.a.name}
                  </text>
                </g>
              </Link>
            );
          })}
        </svg>
      )}
    </div>
  );
}
