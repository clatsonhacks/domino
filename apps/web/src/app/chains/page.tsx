import type { Metadata } from "next";
import { ChainsIndex } from "./ChainsIndex";

export const metadata: Metadata = { title: "Chains" };

export default function Page() {
  return <ChainsIndex />;
}
