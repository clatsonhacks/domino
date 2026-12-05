"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { useAgents, useChains } from "@/lib/api";
import { cn } from "@/lib/cn";
import { NAV } from "./nav";

export const useCommandPalette = create<{ open: boolean; setOpen(o: boolean): void }>((set) => ({ open: false, setOpen: (open) => set({ open }) }));

interface Item {
  label: string;
  hint: string;
  href: string;
}

/** ⌘K: jump to a chain, agent or page. */
export function CommandPalette() {
  const { open, setOpen } = useCommandPalette();
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const router = useRouter();
  const chains = useChains({ enabled: open });
  const agents = useAgents({ enabled: open });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!useCommandPalette.getState().open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  const items = useMemo<Item[]>(() => {
    const all: Item[] = [
      ...NAV.map((n) => ({ label: n.label, hint: "page", href: n.href })),
      ...(chains.data ?? []).slice().reverse().map((c) => ({ label: c.chainId, hint: `chain · ${c.title}`, href: `/chains/${c.chainId}` })),
      ...(agents.data ?? []).map((a) => ({ label: a.name, hint: `agent · ${a.agentId}`, href: `/agents/${a.agentId}` })),
    ];
    const s = q.trim().toLowerCase();
    return (s ? all.filter((x) => `${x.label} ${x.hint}`.toLowerCase().includes(s)) : all).slice(0, 12);
  }, [q, chains.data, agents.data]);

  const go = (it: Item | undefined) => {
    if (!it) return;
    setOpen(false);
    setQ("");
    router.push(it.href);
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-ink-950/70" />
        <Dialog.Content className="fixed left-1/2 top-[12vh] z-[81] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 rounded-[var(--radius-md)] border border-line-600 bg-ink-850">
          <Dialog.Title className="sr-only">Jump to</Dialog.Title>
          <Dialog.Description className="sr-only">Search chains, agents and pages</Dialog.Description>
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setI(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setI((x) => Math.min(items.length - 1, x + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setI((x) => Math.max(0, x - 1));
              } else if (e.key === "Enter") go(items[i]);
            }}
            placeholder="Jump to a chain, agent or page…"
            aria-label="Search"
            className="h-12 w-full border-b border-line-700 bg-transparent px-4 data text-fg-100 placeholder:text-fg-500 focus:shadow-none"
          />
          <ul role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto py-1">
            {items.map((it, k) => (
              <li key={it.href} role="option" aria-selected={k === i}>
                <button
                  type="button"
                  onMouseEnter={() => setI(k)}
                  onClick={() => go(it)}
                  className={cn("flex w-full items-baseline justify-between gap-3 px-4 py-2 text-left", k === i && "bg-ink-800")}
                >
                  <span className="data text-fg-100">{it.label}</span>
                  <span className="truncate micro text-fg-400">{it.hint}</span>
                </button>
              </li>
            ))}
            {items.length === 0 && <li className="px-4 py-3 body-sm text-fg-400">No match.</li>}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
