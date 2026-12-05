import type { ReactNode } from "react";
import { ProofFooter } from "@/components/shell/ProofFooter";
import { TickerTape } from "@/components/shell/TickerTape";
import { TopBar } from "@/components/shell/TopBar";

/** The forecasting network's pages (chains, forecasters, leaderboard, trades, treasury) keep their own look. */
export default function LabLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grain min-h-screen bg-ink-900 text-fg-100">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-2 focus:z-[200] focus:bg-amber-400 focus:px-3 focus:py-1 focus:text-ink-900">
        Skip to content
      </a>
      <TopBar />
      <TickerTape />
      <main id="main" className="mx-auto w-full max-w-[1440px] px-4 pt-6 md:px-5 md:pt-8 xl:px-8">
        {children}
      </main>
      <ProofFooter />
    </div>
  );
}
