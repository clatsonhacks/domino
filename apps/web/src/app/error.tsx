"use client";

export default function Error({ error, reset }: { error: Error; reset(): void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 py-16">
      <p className="slug text-no-400">SOMETHING BROKE</p>
      <h1 className="display-lg text-fg-100">This view failed to render.</h1>
      <p className="data-sm text-fg-400">{error.message}</p>
      <button type="button" onClick={reset} className="h-8 rounded-[var(--radius-sm)] border border-line-600 px-3 slug text-fg-300 hover:text-fg-100">
        Retry
      </button>
    </div>
  );
}
