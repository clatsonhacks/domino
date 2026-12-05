"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

/** Whether the chains sidebar is open; remembered in this browser. */
export const useChainsUI = create<{ open: boolean; setOpen(o: boolean): void; toggle(): void }>()(
  persist((set, get) => ({ open: true, setOpen: (open) => set({ open }), toggle: () => set({ open: !get().open }) }), { name: "domino-chains-sidebar" }),
);
