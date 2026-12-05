import type { Metadata } from "next";
import { MarketScreen } from "./MarketScreen";

export const metadata: Metadata = { title: "Market" };

export default async function Page({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return <MarketScreen address={address} />;
}
