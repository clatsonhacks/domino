import { scaleLinear } from "@visx/scale";
import { LinePath } from "@visx/shape";

export function Sparkline({
  values,
  width = 120,
  height = 24,
  stroke = "var(--color-fg-300)",
  zero = false,
  label,
}: {
  values: number[];
  width?: number;
  height?: number;
  stroke?: string;
  zero?: boolean;
  label?: string;
}) {
  if (values.length < 2) {
    return (
      <svg width={width} height={height} role="img" aria-label={label ?? "not enough data"}>
        <line x1={0} x2={width} y1={height / 2} y2={height / 2} stroke="var(--color-line-600)" strokeDasharray="2 3" />
      </svg>
    );
  }
  const lo = Math.min(...values, zero ? 0 : Infinity);
  const hi = Math.max(...values, zero ? 0 : -Infinity);
  const x = scaleLinear({ domain: [0, values.length - 1], range: [2, width - 3] });
  const y = scaleLinear({ domain: [lo, hi === lo ? lo + 1 : hi], range: [height - 3, 3] });
  const last = values[values.length - 1]!;
  return (
    <svg width={width} height={height} role="img" aria-label={label ?? `trend, last ${last.toFixed(3)}`}>
      {zero && <line x1={0} x2={width} y1={y(0)} y2={y(0)} stroke="var(--color-line-600)" strokeDasharray="2 3" />}
      <LinePath data={values} x={(_, i) => x(i)} y={(d) => y(d)} stroke={stroke} strokeWidth={1.25} fill="none" />
      <circle cx={x(values.length - 1)} cy={y(last)} r={2} fill={stroke} />
    </svg>
  );
}
