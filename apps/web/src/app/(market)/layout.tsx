import { Suspense, type ReactNode } from "react";
import Header from "@/components/dk/Header";
import { Footer } from "@/components/dk/Page";

export default function MarketLayout({ children }: { children: ReactNode }) {
  return (
    <div className="dk">
      <div className="dk-bg" aria-hidden />
      <Suspense>
        <Header />
      </Suspense>
      {children}
      <Footer />
    </div>
  );
}
