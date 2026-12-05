import type { Metadata } from "next";
import { Specimens } from "./Specimens";

export const metadata: Metadata = { title: "Component specimens", robots: { index: false } };

export default function Page() {
  return <Specimens />;
}
