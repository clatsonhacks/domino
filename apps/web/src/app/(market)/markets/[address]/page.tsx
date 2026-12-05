import type { Metadata } from "next";
import { Suspense } from "react";
import MarketView from "./MarketView";

export const metadata: Metadata = { title: "Market" };

export default async function Page({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return (
    <Suspense>
      <MarketView address={address} />
    </Suspense>
  );
}
