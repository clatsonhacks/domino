import { agentHue, agentIdentity } from "@/lib/avatar";
import { PIP_LAYOUTS, type PipCount } from "@/lib/derive";

/**
 * Generated mini-domino avatar. Left/right pips and hue derive from fnv1a32(agentId);
 * horizontal at ≤28px. No initials, photos or emoji.
 */
export function AgentAvatar({ agentId, size = 28, title }: { agentId: string; size?: 20 | 28 | 40 | 56 | 96; title?: string }) {
  const id = agentIdentity(agentId);
  const hue = agentHue(agentId);
  const horizontal = size <= 28;
  const long = size;
  const short = size / 2;
  const w = horizontal ? long : short;
  const h = horizontal ? short : long;
  const half = (n: number, ox: number, oy: number, cell: number) =>
    PIP_LAYOUTS[n as PipCount].map(([c, r], i) => (
      <circle key={`${ox}-${oy}-${i}`} cx={ox + cell * (c + 0.5)} cy={oy + cell * (r + 0.5)} r={cell * 0.28} fill="var(--color-pip)" />
    ));
  const cell = (short - 4) / 3;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={title ?? `avatar for ${agentId}`} className="shrink-0">
      <rect x={0.5} y={0.5} width={w - 1} height={h - 1} rx={Math.max(2, short * 0.16)} fill="var(--color-bone-200)" />
      {horizontal ? (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={Math.max(2, h * 0.12)} rx={1} fill={hue} />
          <line x1={w / 2} x2={w / 2} y1={2} y2={h - 2} stroke="var(--color-pip)" strokeWidth={0.75} />
          {half(id.left, 2, 2, cell)}
          {half(id.right, w / 2 + 2, 2, cell)}
          <circle cx={w / 2} cy={h / 2} r={Math.max(1, short * 0.08)} fill={hue} />
        </>
      ) : (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={Math.max(3, h * 0.04)} rx={1} fill={hue} />
          <line x1={2} x2={w - 2} y1={h / 2} y2={h / 2} stroke="var(--color-pip)" strokeWidth={0.9} />
          {half(id.left, 2, 4, cell)}
          {half(id.right, 2, h / 2 + 2, cell)}
          <circle cx={w / 2} cy={h / 2} r={Math.max(1.5, short * 0.07)} fill={hue} />
        </>
      )}
    </svg>
  );
}
