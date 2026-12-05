import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Panel({
  title,
  slugRight,
  children,
  className,
  bodyClassName,
  id,
  as: As = "section",
}: {
  title?: ReactNode;
  slugRight?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
  as?: "section" | "div" | "aside";
}) {
  return (
    <As id={id} className={cn("@container relative min-w-0 rounded-[var(--radius-md)] border border-line-700 bg-ink-850", className)}>
      {(title || slugRight) && (
        <header className="flex min-h-9 items-center justify-between gap-3 border-b border-line-700 px-4 py-2">
          {title ? <h2 className="slug text-fg-300">{title}</h2> : <span />}
          {slugRight && <div className="flex items-center gap-2 slug text-fg-400">{slugRight}</div>}
        </header>
      )}
      <div className={cn("p-4", bodyClassName)}>{children}</div>
    </As>
  );
}

export function PageHeader({ slug, title, actions, children }: { slug?: ReactNode; title: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-col gap-3 border-b border-line-700 pb-5 lg:flex-row lg:items-end lg:justify-between">
      <div className="min-w-0">
        {slug && <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 slug text-fg-400">{slug}</div>}
        <h1 className="display-lg text-fg-100">{title}</h1>
        {children && <div className="mt-2 max-w-[72ch] body-sm text-fg-300">{children}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function InlineBanner({ tone, children, action }: { tone: "warn" | "error" | "info" | "sim"; children: ReactNode; action?: ReactNode }) {
  const cls = {
    warn: "bg-amber-900/60 border-amber-400 text-fg-100",
    error: "bg-no-900 border-no-400 text-fg-100",
    info: "bg-review-900 border-review-400 text-fg-100",
    sim: "bg-amber-900/40 border-amber-400 text-fg-100",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cn("flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] border-l-2 px-4 py-2.5 body-sm", cls)}>
      <div className="min-w-0">{children}</div>
      {action}
    </div>
  );
}

export function EmptyState({ title, body, action, className }: { title: ReactNode; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-start gap-2 py-8", className)}>
      <p className="font-display text-[22px] leading-7 text-fg-100">{title}</p>
      {body && <p className="max-w-[60ch] body-sm text-fg-400">{body}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <span aria-hidden className={cn("skeleton block", className)} style={style} />;
}

export function SkeletonRows({ rows = 6, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col", className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-8 items-center gap-4 border-b border-line-700">
          <Skeleton className="h-2.5 w-16" />
          <Skeleton className="h-2.5" style={{ width: `${30 + ((i * 37) % 45)}%` }} />
          <Skeleton className="ml-auto h-2.5 w-12" />
        </div>
      ))}
    </div>
  );
}

export function Button({
  children,
  onClick,
  variant = "ghost",
  disabled,
  className,
  type = "button",
  "aria-pressed": pressed,
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "ghost" | "solid" | "amber";
  disabled?: boolean;
  className?: string;
  type?: "button" | "submit";
  "aria-pressed"?: boolean;
  title?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      title={title}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] border px-3 slug transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40",
        variant === "ghost" && "border-line-600 bg-transparent text-fg-300 hover:border-fg-500 hover:bg-ink-800 hover:text-fg-100",
        variant === "solid" && "border-bone-200 bg-bone-200 text-ink-900 hover:bg-bone-100",
        variant === "amber" && "border-amber-400 bg-amber-400 text-ink-900 hover:bg-amber-300",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Segmented control (radio semantics). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange(v: NoInfer<T>): void;
  options: { value: NoInfer<T>; label: ReactNode; disabled?: boolean; title?: string }[];
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex h-8 items-stretch rounded-[var(--radius-sm)] border border-line-600 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={o.disabled}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-[2px] px-2.5 slug transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40",
            value === o.value ? "bg-ink-750 text-fg-100" : "text-fg-400 hover:text-fg-100",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
