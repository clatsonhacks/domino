"use client";

import { scaleLinear } from "@visx/scale";
import { useState } from "react";
import { calibrationStats, wilson } from "@/lib/derive";
import type { AgentSummary } from "@/lib/types";

/** Reliability diagram: forecast bin vs observed frequency, dot area ∝ count, Wilson 90% whiskers. */
export function CalibrationPlot({ bins, hue }: { bins: AgentSummary["calibration"]; hue: string }) {
  const [asTable, setAsTable] = useState(false);
  const S = 320;
  const m = 30;
  const x = scaleLinear({ domain: [0, 1], range: [m, S - 10] });
  const y = scaleLinear({ domain: [0, 1], range: [S - m, 10] });
  const st = calibrationStats(bins);
  const maxN = Math.max(1, ...bins.map((b) => b.n));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <button type="button" onClick={() => setAsTable((v) => !v)} className="slug text-fg-400 hover:text-fg-100" aria-pressed={asTable}>
          {asTable ? "View as chart" : "View as table"}
        </button>
      </div>
      {asTable ? (
        <table className="w-full">
          <thead>
            <tr className="border-b border-line-700 text-left slug text-fg-400">
              <th scope="col" className="py-2 font-medium">Bin</th>
              <th scope="col" className="text-right font-medium">n</th>
              <th scope="col" className="text-right font-medium">Mean forecast</th>
              <th scope="col" className="text-right font-medium">Observed</th>
            </tr>
          </thead>
          <tbody>
            {bins.map((b) => (
              <tr key={b.bin} className="h-8 border-b border-line-700 data-sm text-fg-300">
                <th scope="row" className="text-left font-normal">{(b.bin / 10).toFixed(1)}–{((b.bin + 1) / 10).toFixed(1)}</th>
                <td className="text-right">{b.n}</td>
                <td className="text-right">{b.meanPredicted.toFixed(2)}</td>
                <td className="text-right">{b.observedRate.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative">
          <svg viewBox={`0 0 ${S} ${S}`} width="100%" style={{ maxWidth: S }} role="img" aria-label={`Calibration over ${st.n} scored nodes`}>
            <title>Calibration</title>
            {[0, 0.25, 0.5, 0.75, 1].map((v) => (
              <g key={v}>
                <line x1={x(0)} x2={x(1)} y1={y(v)} y2={y(v)} stroke="var(--color-line-700)" />
                <text x={m - 6} y={y(v) + 3} textAnchor="end" fill="var(--color-fg-500)" style={{ font: "10px var(--font-mono)" }}>{v}</text>
                <text x={x(v)} y={S - m + 14} textAnchor="middle" fill="var(--color-fg-500)" style={{ font: "10px var(--font-mono)" }}>{v}</text>
              </g>
            ))}
            <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} stroke="var(--color-fg-500)" strokeDasharray="4 4" />
            {bins.map((b) => {
              const [lo, hi] = wilson(Math.round(b.observedRate * b.n), b.n);
              return (
                <g key={b.bin}>
                  <line x1={x(b.meanPredicted)} x2={x(b.meanPredicted)} y1={y(lo)} y2={y(hi)} stroke={hue} strokeOpacity={0.5} />
                  <circle cx={x(b.meanPredicted)} cy={y(b.observedRate)} r={3 + 7 * Math.sqrt(b.n / maxN)} fill={hue} fillOpacity={0.75} stroke="var(--color-ink-900)" />
                </g>
              );
            })}
          </svg>
          {st.n < 20 && (
            <p className="absolute left-10 top-3 max-w-[220px] rounded-[2px] bg-ink-900/85 px-2 py-1 micro text-fg-300">
              Too few scored nodes for calibration (n={st.n}). Read the shape, not the points.
            </p>
          )}
        </div>
      )}
      <dl className="grid grid-cols-3 gap-2 border-t border-line-700 pt-2">
        <div>
          <dt className="slug text-fg-400">Brier ≈</dt>
          <dd className="data text-fg-100">{st.brier.toFixed(3)}</dd>
        </div>
        <div>
          <dt className="slug text-fg-400">Sharpness</dt>
          <dd className="data text-fg-100">{st.sharpness.toFixed(3)}</dd>
        </div>
        <div>
          <dt className="slug text-fg-400">n</dt>
          <dd className="data text-fg-100">{st.n}</dd>
        </div>
      </dl>
    </div>
  );
}
