"use client";

import * as T from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";

/** Tooltip that opens on hover and focus (200ms). Content is supplementary, never essential. */
export function Tip({ content, children, side = "top", asChild = true }: { content: ReactNode; children: ReactNode; side?: "top" | "bottom" | "left" | "right"; asChild?: boolean }) {
  if (content === null || content === undefined || content === "") return <>{children}</>;
  return (
    <T.Root delayDuration={200}>
      <T.Trigger asChild={asChild}>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          collisionPadding={12}
          className="z-[90] max-w-[360px] rounded-[var(--radius-sm)] border border-line-600 bg-ink-800 px-2.5 py-1.5 data-sm text-fg-100 shadow-[0_8px_24px_-8px_#000]"
        >
          {content}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

export const TipProvider = T.Provider;
