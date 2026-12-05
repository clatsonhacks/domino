"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { apiPost, useAgentKey } from "@/lib/markets";

export interface Step {
  tool: string;
  input: unknown;
  ok: boolean;
  output: unknown;
}
export interface Msg {
  role: "user" | "assistant";
  content: string;
  steps?: Step[];
  error?: boolean;
}

export const WRITE_TOOLS = new Set(["buy", "sell", "redeem", "launch_market", "set_rule", "cancel_rule", "get_test_tokens"]);

/** One conversation with the Domino agent (same tools as MCP, same account limits). */
export function useAgentChat(mode?: "create", onSteps?: (steps: Step[]) => void) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const key = useAgentKey((s) => s.key);
  const qc = useQueryClient();

  const send = async (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    const next: Msg[] = [...messages, { role: "user", content: t }];
    setMessages(next);
    setBusy(true);
    try {
      const r = await apiPost<{ reply: string; steps: Step[] }>(
        "/api/agent/chat",
        { mode, messages: next.filter((m) => !m.error).map(({ role, content }) => ({ role, content })) },
        key,
      );
      setMessages([...next, { role: "assistant", content: r.reply || "(no reply)", steps: r.steps }]);
      onSteps?.(r.steps);
      if (r.steps.some((s) => s.ok && WRITE_TOOLS.has(s.tool))) void qc.invalidateQueries();
    } catch (e) {
      setMessages([...next, { role: "assistant", content: (e as Error).message, error: true }]);
    } finally {
      setBusy(false);
    }
  };
  return { messages, busy, send, reset: () => setMessages([]) };
}
