import { cn } from "@/lib/cn";
import { NODE_STATE_LABEL } from "@/lib/derive";
import type { NodeState } from "@/lib/types";

const FILL: Record<NodeState, string> = {
  scheduled: "border border-dashed border-bone-400 bg-transparent",
  open: "bg-bone-200 shadow-[var(--shadow-glow-amber)]",
  awaiting: "bg-bone-200 outline outline-1 outline-amber-400",
  resolved_yes: "bg-yes-400",
  resolved_no: "bg-bone-600 relative after:absolute after:inset-0 after:bg-[linear-gradient(to_top_right,transparent_45%,var(--color-no-400)_45%,var(--color-no-400)_58%,transparent_58%)]",
  invalid: "bg-ink-750 hatch-void border border-line-600",
  needs_review: "bg-bone-200 outline outline-1 outline-review-400",
};

/** The app's sparkline: 10×20 tiles joined by hairlines; fallen tiles lie flat (20×10). */
export function MiniChain({ nodes, size = 1, className }: { nodes: { id: string; state: NodeState }[]; size?: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-end", className)} role="img" aria-label={nodes.map((n) => `${n.id}: ${NODE_STATE_LABEL[n.state].toLowerCase()}`).join(", ")}>
      {nodes.map((n, i) => {
        const fallen = n.state === "resolved_yes";
        return (
          <span key={n.id} className="inline-flex items-end">
            {i > 0 && <span aria-hidden className="mb-[5px] h-px bg-line-600" style={{ width: 8 * size }} />}
            <span
              aria-hidden
              className={cn("inline-block rounded-[2px]", FILL[n.state])}
              style={{ width: (fallen ? 20 : 10) * size, height: (fallen ? 10 : 20) * size }}
            />
          </span>
        );
      })}
    </span>
  );
}
