"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { useState, type ReactNode } from "react";
import { useDominoStream } from "@/lib/stream";
import { TipProvider } from "../primitives/Tooltip";
import { useAnnouncer } from "./announcer";
import { CommandPalette } from "./CommandPalette";

function Stream() {
  useDominoStream();
  return null;
}

function LiveRegion() {
  const msg = useAnnouncer((s) => s.message);
  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only-live">
      {msg}
    </div>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: 2_000, refetchOnWindowFocus: false } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user">
        <TipProvider delayDuration={200}>
          <Stream />
          <LiveRegion />
          <CommandPalette />
          {children}
        </TipProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
