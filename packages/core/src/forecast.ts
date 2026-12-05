import { z } from "zod";
import type { ChainSpec } from "./spec.js";

/**
 * An agent's forecast for a chain.
 * Root: P(root).
 * Every other node: P(node | parent happened) and P(node | parent did not happen).
 * Together these define the full joint distribution over the chain.
 */
export const RootForecast = z.object({ p: z.number().min(0).max(1) });
export const LinkForecast = z.object({
  pGivenParent: z.number().min(0).max(1),
  pGivenNotParent: z.number().min(0).max(1),
});

export const ChainForecast = z.object({
  chainId: z.string(),
  agentId: z.string(),
  root: RootForecast,
  links: z.record(z.string(), LinkForecast),
  /** Optional short rationale per node; revealed with the forecast. */
  rationale: z.record(z.string(), z.string()).optional(),
});

export type ChainForecast = z.infer<typeof ChainForecast>;

/** Check a forecast covers exactly the spec's nodes. */
export function validateForecast(spec: ChainSpec, forecast: ChainForecast): string[] {
  const errors: string[] = [];
  if (forecast.chainId !== spec.id) errors.push(`chainId ${forecast.chainId} does not match spec ${spec.id}`);
  const nonRoot = spec.nodes.filter((n) => n.parent !== null).map((n) => n.id);
  for (const id of nonRoot) {
    if (!forecast.links[id]) errors.push(`missing link forecast for node ${id}`);
  }
  const root = spec.nodes.find((n) => n.parent === null);
  for (const id of Object.keys(forecast.links)) {
    if (!nonRoot.includes(id)) {
      errors.push(id === root?.id ? `root ${id} must use root.p, not links` : `unknown node ${id}`);
    }
  }
  return errors;
}
