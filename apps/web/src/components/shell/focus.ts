"use client";

import { create } from "zustand";

/** Symbols of the chain in focus (the ticker underlines them). */
export const useFocusSymbols = create<{ symbols: string[]; set(s: string[]): void }>((set) => ({ symbols: [], set: (symbols) => set({ symbols }) }));
