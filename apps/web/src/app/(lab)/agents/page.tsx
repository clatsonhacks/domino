import type { Metadata } from "next";
import { AgentsRoster } from "./AgentsRoster";

export const metadata: Metadata = { title: "Agents" };

export default function Page() {
  return <AgentsRoster />;
}
