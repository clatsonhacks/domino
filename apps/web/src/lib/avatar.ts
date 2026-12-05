/** Deterministic agent identity (design-spec §8.4). */
export function fnv1a32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export const AGENT_HUES = [18, 52, 96, 140, 188, 214, 262, 332] as const;

export function agentIdentity(agentId: string): { left: number; right: number; hue: number } {
  const h = fnv1a32(agentId);
  return { left: h % 7, right: (h >>> 3) % 7, hue: AGENT_HUES[(h >>> 6) % 8]! };
}

export function agentHue(agentId: string, l = 0.78, c = 0.11): string {
  if (agentId === "baseline") return "var(--color-fg-300)";
  return `oklch(${l} ${c} ${agentIdentity(agentId).hue})`;
}
