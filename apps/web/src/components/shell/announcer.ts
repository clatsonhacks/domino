"use client";

import { create } from "zustand";

/** One polite live region for the app, throttled to one announcement per 3s. */
interface Announcer {
  message: string;
  last: number;
  announce(msg: string): void;
}

export const useAnnouncer = create<Announcer>((set, get) => ({
  message: "",
  last: 0,
  announce: (msg) => {
    const now = Date.now();
    if (now - get().last < 3000) {
      setTimeout(() => get().announce(msg), 3000 - (now - get().last));
      return;
    }
    set({ message: msg, last: now });
  },
}));
