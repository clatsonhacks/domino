import { z } from "zod";

/**
 * A chain spec is pre-registered on HCS before any forecast is made.
 * Nothing in it may change afterwards: data sources, thresholds and
 * windows are fixed so the resolver cannot pick outcomes after the fact.
 */

const isoTime = z.string().datetime({ offset: true });

/** Price move of a Pyth feed over a fixed window. */
export const PythMoveSource = z.object({
  kind: z.literal("pyth_move"),
  /** Pyth price feed id (hex, 0x-prefixed). */
  feedId: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  /** Human-readable symbol, e.g. "FX.USDXY". Informational only. */
  symbol: z.string(),
  direction: z.enum(["up", "down"]),
  /**
   * Threshold for the move. "pct" = percent move; "abs" = change in price units
   * (e.g. 0.05 for a 5bp move in a yield quoted in %); "sigma" = multiple of the
   * realised volatility supplied at resolution.
   */
  threshold: z.discriminatedUnion("unit", [
    z.object({ unit: z.literal("pct"), value: z.number().positive() }),
    z.object({ unit: z.literal("abs"), value: z.number().positive() }),
    z.object({ unit: z.literal("sigma"), value: z.number().positive() }),
  ]),
  /** Reject price prints whose confidence interval exceeds this fraction of price. */
  maxConfidenceRatio: z.number().positive().default(0.005),
});

/** Change in a Kalshi market's implied probability over a fixed window. */
export const KalshiShiftSource = z.object({
  kind: z.literal("kalshi_shift"),
  marketTicker: z.string(),
  direction: z.enum(["up", "down"]),
  /** Minimum change in implied probability, in percentage points. */
  minChangePp: z.number().positive(),
});

/** A published statistic (e.g. BLS CPI) compared with a threshold. */
export const ReleaseValueSource = z.object({
  kind: z.literal("release_value"),
  /** Where the value is published, e.g. "BLS CUUR0000SA0 YoY". */
  series: z.string(),
  comparator: z.enum([">", ">=", "<", "<="]),
  value: z.number(),
});

/** A judgment call. Settles only through the held (review-before-settle) path. */
export const JudgmentSource = z.object({
  kind: z.literal("judgment"),
  question: z.string(),
  /** Number of independent resolvers that must agree. */
  resolversRequired: z.number().int().min(2).default(2),
});

export const NodeSource = z.discriminatedUnion("kind", [
  PythMoveSource,
  KalshiShiftSource,
  ReleaseValueSource,
  JudgmentSource,
]);

export const ChainNode = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  label: z.string(),
  /** Parent node id; null for the root. Chains are trees: one parent per node. */
  parent: z.string().nullable(),
  /** Link type used for per-link-type report cards, e.g. "yield->dxy". */
  linkType: z.string(),
  source: NodeSource,
  window: z.object({ start: isoTime, end: isoTime }),
});

export const ChainSpec = z
  .object({
    id: z.string().regex(/^[a-z0-9_-]+$/),
    title: z.string(),
    /** Forecasts must be committed before this time. */
    commitDeadline: isoTime,
    /** At most 8 nodes, so a full reveal (with rationales) always fits in one HCS message (20 chunks). */
    nodes: z.array(ChainNode).min(2).max(8),
  })
  .superRefine((spec, ctx) => {
    const byId = new Map(spec.nodes.map((n) => [n.id, n]));
    if (byId.size !== spec.nodes.length) {
      ctx.addIssue({ code: "custom", message: "duplicate node id" });
    }
    const roots = spec.nodes.filter((n) => n.parent === null);
    if (roots.length !== 1) {
      ctx.addIssue({ code: "custom", message: `expected exactly one root, found ${roots.length}` });
    }
    for (const node of spec.nodes) {
      const start = Date.parse(node.window.start);
      const end = Date.parse(node.window.end);
      if (!(end > start)) {
        ctx.addIssue({ code: "custom", message: `node ${node.id}: window end must be after start` });
      }
      if (node.parent === null) {
        if (Date.parse(spec.commitDeadline) > start) {
          ctx.addIssue({ code: "custom", message: "commit deadline must be at or before the root window start" });
        }
        continue;
      }
      const parent = byId.get(node.parent);
      if (!parent) {
        ctx.addIssue({ code: "custom", message: `node ${node.id}: unknown parent ${node.parent}` });
        continue;
      }
      // A child's window must start after its parent's window closes,
      // so the parent's outcome is known before the child is measured.
      if (start < Date.parse(parent.window.end)) {
        ctx.addIssue({
          code: "custom",
          message: `node ${node.id}: window starts before parent ${parent.id} window ends`,
        });
      }
    }
    // Reject cycles.
    for (const node of spec.nodes) {
      const seen = new Set<string>();
      let cur: string | null = node.id;
      while (cur !== null) {
        if (seen.has(cur)) {
          ctx.addIssue({ code: "custom", message: `cycle through node ${node.id}` });
          break;
        }
        seen.add(cur);
        cur = byId.get(cur)?.parent ?? null;
      }
    }
  });

export type NodeSource = z.infer<typeof NodeSource>;
export type ChainNode = z.infer<typeof ChainNode>;
export type ChainSpec = z.infer<typeof ChainSpec>;

export function parseChainSpec(input: unknown): ChainSpec {
  return ChainSpec.parse(input);
}

/** Nodes ordered so every parent comes before its children. */
export function topoOrder(spec: ChainSpec): ChainNode[] {
  const children = new Map<string | null, ChainNode[]>();
  for (const n of spec.nodes) {
    const list = children.get(n.parent) ?? [];
    list.push(n);
    children.set(n.parent, list);
  }
  const out: ChainNode[] = [];
  const queue = [...(children.get(null) ?? [])];
  while (queue.length > 0) {
    const n = queue.shift()!;
    out.push(n);
    queue.push(...(children.get(n.id) ?? []));
  }
  return out;
}
