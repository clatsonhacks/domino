import type { Metadata } from "next";
import { TradesScreen } from "./TradesScreen";

export const metadata: Metadata = { title: "Trades" };

export default function Page() {
  return <TradesScreen />;
}
