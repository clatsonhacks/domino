import { cn } from "@/lib/cn";
import { fmtSkill } from "@/lib/format";
import { Tip } from "./Tooltip";

/** Diverging 9-step scale, clamped at ±clamp. */
export function skillColor(skill: number | null | undefined, clamp = 0.25): string {
  if (skill === null || skill === undefined || !Number.isFinite(skill)) return "var(--color-skill-0)";
  const t = Math.max(-1, Math.min(1, skill / clamp));
  const step = Math.round(Math.abs(t) * 4);
  if (step === 0) return "var(--color-skill-0)";
  return `var(--color-skill-${t > 0 ? "p" : "n"}${step})`;
}

/** Text colour for a skill value on ink (AA): only the endpoints of the scale are used for text. */
export function skillTextClass(skill: number | null | undefined): string {
  if (skill === null || skill === undefined || !Number.isFinite(skill) || Math.abs(skill) < 0.0005) return "text-fg-300";
  return skill > 0 ? "text-yes-400" : "text-no-400";
}

export function SkillValue({ skill, nEff, className, dimBelow = 10 }: { skill: number | null | undefined; nEff?: number; className?: string; dimBelow?: number }) {
  const dim = nEff !== undefined && nEff < dimBelow;
  const el = <span className={cn("data tnum", skillTextClass(skill), dim && "opacity-55", className)}>{fmtSkill(skill)}</span>;
  return dim ? <Tip content={`Not enough graded links to claim skill (n=${nEff})`}>{el}</Tip> : el;
}
