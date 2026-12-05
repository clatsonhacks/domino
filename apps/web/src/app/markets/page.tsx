import type { Metadata } from "next";
import { MarketsScreen } from "./MarketsScreen";

export const metadata: Metadata = { title: "Markets" };

export default function Page() {
  return <MarketsScreen />;
}
