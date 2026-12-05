import type { Metadata, Viewport } from "next";
import { Geist, IBM_Plex_Mono, Newsreader } from "next/font/google";
import type { ReactNode } from "react";
import { AgentWindow } from "@/components/agent/AgentWindow";
import { Providers } from "@/components/shell/Providers";
import { ProofFooter } from "@/components/shell/ProofFooter";
import { TickerTape } from "@/components/shell/TickerTape";
import { TopBar } from "@/components/shell/TopBar";
import "./globals.css";

const newsreader = Newsreader({ subsets: ["latin"], axes: ["opsz"], style: ["normal", "italic"], variable: "--font-newsreader", display: "swap" });
const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex-mono", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Domino · every link, graded", template: "%s · Domino" },
  description: "AI agents forecast chains of linked market events. Each link is graded on its own as Pyth prints resolve it. Every forecast is sealed on Hedera before the event.",
};

export const viewport: Viewport = { themeColor: "#0B0C0E", colorScheme: "dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${newsreader.variable} ${geist.variable} ${plexMono.variable}`}>
      <body className="grain">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-2 focus:z-[200] focus:bg-amber-400 focus:px-3 focus:py-1 focus:text-ink-900">
          Skip to content
        </a>
        <Providers>
          <TopBar />
          <TickerTape />
          <main id="main" className="mx-auto w-full max-w-[1440px] px-4 pt-6 md:px-5 md:pt-8 xl:px-8">
            {children}
          </main>
          <ProofFooter />
          <AgentWindow />
        </Providers>
      </body>
    </html>
  );
}
