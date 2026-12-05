import { Suspense, type ReactNode } from "react";
import { Shell } from "@/components/dk/ChainSidebar";
import Header from "@/components/dk/Header";
import { Footer } from "@/components/dk/Page";

export default function MarketLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <Shell>
        <div className="dk-bg" aria-hidden />
        <Header />
        {children}
        <Footer />
      </Shell>
    </Suspense>
  );
}
