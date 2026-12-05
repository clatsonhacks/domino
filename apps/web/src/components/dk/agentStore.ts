"use client";

import { create } from "zustand";

/** Lets any part of the app open the agent window, optionally with a message to send. */
export const useAgentUI = create<{ open: boolean; pending: string | null; setOpen(o: boolean): void; ask(text: string): void; take(): string | null }>()((set, get) => ({
  open: false,
  pending: null,
  setOpen: (open) => set({ open }),
  ask: (text) => set({ open: true, pending: text }),
  take: () => {
    const p = get().pending;
    if (p) set({ pending: null });
    return p;
  },
}));
