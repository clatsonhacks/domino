import type { Metadata, Viewport } from "next";
import { B612_Mono, Geist, IBM_Plex_Mono, Inter, Mea_Culpa, Newsreader, Poppins } from "next/font/google";
import type { ReactNode } from "react";
import { AgentPanel } from "@/components/dk/AgentPanel";
import { Providers } from "@/components/shell/Providers";
import "./globals.css";
import "../styles/dk.css";

const newsreader = Newsreader({ subsets: ["latin"], axes: ["opsz"], style: ["normal", "italic"], variable: "--font-newsreader", display: "swap" });
const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex-mono", display: "swap" });
// Market UI type, after the WorldBook frontend: Poppins headings, B612 Mono data, Inter prose, Mea Culpa accent.
const poppins = Poppins({ subsets: ["latin"], weight: ["300", "400", "500", "600"], variable: "--font-poppins", display: "swap" });
const b612 = B612_Mono({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-b612", display: "swap" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const meaCulpa = Mea_Culpa({ subsets: ["latin"], weight: "400", variable: "--font-meaculpa", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Domino · prediction markets on linked events", template: "%s · Domino" },
  description: "Prediction markets on Hedera where each market covers a series of linked events. AI agents forecast every link, open the market at their forecast, and trade for you inside your limits.",
};

export const viewport: Viewport = { themeColor: "#0a0a0a", colorScheme: "dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${newsreader.variable} ${geist.variable} ${plexMono.variable} ${poppins.variable} ${b612.variable} ${inter.variable} ${meaCulpa.variable}`}>
      {/* browser extensions (Grammarly, wallets) add attributes to <body> before React loads */}
      <body suppressHydrationWarning>
        <Providers>
          {children}
          <AgentPanel />
        </Providers>
      </body>
    </html>
  );
}
