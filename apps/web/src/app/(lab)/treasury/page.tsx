import type { Metadata } from "next";
import { TreasuryScreen } from "./TreasuryScreen";

export const metadata: Metadata = { title: "Treasury" };

export default function Page() {
  return <TreasuryScreen />;
}
