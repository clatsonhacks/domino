"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Menu, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useHealth } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmtRelative, fmtTime } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { useStreamStore } from "@/lib/stream";
import { DominoMark, HbarGlyph } from "../primitives/Glyphs";
import { LiveDot } from "../primitives/LiveDot";
import { NumberRoll } from "../primitives/NumberRoll";
import { Tip } from "../primitives/Tooltip";
import { useCommandPalette } from "./CommandPalette";
import { NAV } from "./nav";


function NavLink({ href, label, onClick }: { href: string; label: string; onClick?(): void }) {
  const path = usePathname();
  const active = path === href || path.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn("relative py-1 slug transition-colors", active ? "text-fg-100" : "text-fg-400 hover:text-fg-100")}
    >
      {label}
      {active && <span aria-hidden className="absolute inset-x-0 -bottom-[7px] h-[2px] bg-amber-400" />}
    </Link>
  );
}

function NetworkPill() {
  const health = useHealth();
  const { status, lastEventAt, maxSeq } = useStreamStore();
  const now = useNow(1000);
  const age = lastEventAt && now ? now - lastEventAt : Infinity;
  const tone = health.isError || status === "down" ? "down" : age < 10_000 ? "ok" : age < 60_000 ? "warn" : status === "open" ? "ok" : "warn";
  const net = health.data?.network ?? "—";
  const sim = net === "sim";
  return (
    <Tip
      content={
        <span className="flex flex-col gap-0.5">
          <span>API {health.isError ? "unreachable" : "ok"} · stream {status}</span>
          <span className="text-fg-400">registry topic {health.data?.registryTopic ?? "—"}</span>
          <span className="text-fg-400">last stream event {lastEventAt && now ? fmtRelative(lastEventAt, now) : "—"}</span>
          {sim && <span className="text-amber-400">Local simulation network: synthetic topics, no real funds.</span>}
        </span>
      }
    >
      <span tabIndex={0} className="inline-flex h-7 items-center gap-2 rounded-[2px] border border-line-600 px-2 slug text-fg-300">
        <HbarGlyph className="text-fg-100" />
        {sim ? <span className="text-amber-400">SIMULATION</span> : net.toUpperCase()}
        <LiveDot tone={tone} />
        <span className="data-sm text-fg-100">
          #<NumberRoll value={maxSeq} format={(n) => n.toLocaleString("en-US")} />
        </span>
      </span>
    </Tip>
  );
}

function UtcClock() {
  const now = useNow(1000);
  return (
    <span className="data-sm text-fg-300 tnum" aria-label="UTC time">
      {now ? fmtTime(now, true).replace("Z", " UTC") : "--:--:-- UTC"}
    </span>
  );
}

export function TopBar() {
  const open = useCommandPalette((s) => s.setOpen);
  const [menu, setMenu] = useState(false);
  return (
    <header className="sticky top-0 z-50 border-b border-line-700 bg-ink-900/95 backdrop-blur-[2px]">
      <div className="mx-auto flex h-11 max-w-[1440px] items-center gap-6 px-4 md:px-5 xl:px-8">
        <Link href="/" className="flex items-center gap-2" aria-label="Domino home">
          <DominoMark />
          <span className="font-mono text-[13px] font-semibold tracking-[0.12em] text-fg-100">DOMINO</span>
        </Link>
        <nav aria-label="Primary" className="hidden items-center gap-5 md:flex">
          {NAV.map((n) => (
            <NavLink key={n.href} {...n} />
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <span className="hidden sm:inline-flex">
            <NetworkPill />
          </span>
          <span className="hidden lg:inline">
            <UtcClock />
          </span>
          <button
            type="button"
            onClick={() => open(true)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-line-600 px-2 slug text-fg-400 hover:text-fg-100"
            aria-label="Open command palette"
          >
            <Search size={12} strokeWidth={1.5} />
            <span className="hidden sm:inline">⌘K</span>
          </button>
          <Dialog.Root open={menu} onOpenChange={setMenu}>
            <Dialog.Trigger className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-line-600 px-2 slug text-fg-300 md:hidden" aria-label="Open menu">
              <Menu size={12} strokeWidth={1.5} /> MENU
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-[80] bg-ink-950/80" />
              <Dialog.Content className="fixed inset-x-0 top-0 z-[81] border-b border-line-600 bg-ink-850 p-5">
                <div className="mb-4 flex items-center justify-between">
                  <Dialog.Title className="slug text-fg-400">Navigate</Dialog.Title>
                  <Dialog.Close aria-label="Close menu" className="grid size-8 place-items-center text-fg-300">
                    <X size={16} />
                  </Dialog.Close>
                </div>
                <nav className="flex flex-col gap-4" aria-label="Primary mobile">
                  <NavLink href="/" label="Overview" onClick={() => setMenu(false)} />
                  {NAV.map((n) => (
                    <NavLink key={n.href} {...n} onClick={() => setMenu(false)} />
                  ))}
                </nav>
                <div className="mt-5">
                  <NetworkPill />
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      </div>
    </header>
  );
}
