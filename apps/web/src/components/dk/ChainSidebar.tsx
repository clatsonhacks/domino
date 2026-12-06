"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useMarkets, type MarketListItem } from "@/lib/markets";
import { useAgentUI } from "./agentStore";
import { MiniChain } from "./ChainGraph";
import { useChainsUI } from "./chainsStore";
import { IX } from "./Icons";
import { marketNodes } from "./MarketRow";

/** Pages that have no room for the sidebar. */
const showOn = (path: string) => path !== "/";

function Item({ m, on }: { m: MarketListItem; on: boolean }) {
  const nodes = marketNodes(m);
  return (
    <Link href={`/markets/${m.address}`} className={`dk-side__item${on ? " is-on" : ""}${m.view.status === "Open" ? " is-live" : ""}`} aria-current={on ? "page" : undefined}>
      <span className="dk-side__q">
        <i aria-hidden />
        {nodes[nodes.length - 1]!.label}
      </span>
      <MiniChain nodes={nodes} />
    </Link>
  );
}

function ChainSidebar() {
  const path = usePathname();
  const { data, isLoading } = useMarkets();
  const setOpen = useChainsUI((s) => s.setOpen);
  const ask = useAgentUI((s) => s.ask);
  const [q, setQ] = useState("");
  const all = (data ?? []).filter((m) => m.chain);
  const hit = (m: MarketListItem) => !q || m.chain!.nodes.some((n) => n.label.toLowerCase().includes(q.toLowerCase()));
  const groups: [string, MarketListItem[]][] = [
    ["open now", all.filter((m) => m.view.status === "Open" && hit(m))],
    ["opening soon", all.filter((m) => m.view.status === "Pending" && hit(m))],
    ["fallen · settled", all.filter((m) => m.view.status === "Settled" && hit(m))],
    ["voided", all.filter((m) => m.view.status === "Cancelled" && hit(m))],
  ];
  return (
    <aside className="dk-side" aria-label="Markets">
      <div className="dk-side__head">
        <span className="dk-side__title">
          Markets<small>{all.length}</small>
        </span>
        <button className="dk-side__x" onClick={() => setOpen(false)} aria-label="Close markets">
          <IX />
        </button>
      </div>
      <input className="dk-side__search" placeholder="Find an event: BTC, gold, ETH…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a chain" />
      <div className="dk-side__body">
        {isLoading && <p className="dk-side__group">reading hedera…</p>}
        {groups.map(([label, ms]) =>
          ms.length === 0 ? null : (
            <div key={label}>
              <div className="dk-side__group">{label}</div>
              {ms.map((m) => (
                <Item key={`${m.network}:${m.address}`} m={m} on={path === `/markets/${m.address}`} />
              ))}
            </div>
          ),
        )}
        {data && groups.every(([, ms]) => ms.length === 0) && <p className="dk-side__group">no chain matches</p>}
      </div>
      <div className="dk-side__foot">
        <Link href="/create" className="dk-btn">
          New market
        </Link>
        <button className="dk-btn is-ghost" onClick={() => ask("Which chain is most likely to fall next, and why?")}>
          Ask
        </button>
      </div>
    </aside>
  );
}

/** The market pages' frame: the chains sidebar on the left, pages beside it. */
export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const open = useChainsUI((s) => s.open);
  const setOpen = useChainsUI((s) => s.setOpen);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // On phones the sidebar covers the page: start closed, and close it after each navigation.
  useEffect(() => {
    if (window.matchMedia("(max-width: 991px)").matches) setOpen(false);
  }, [path, setOpen]);
  const side = mounted && open && showOn(path);
  return (
    <div className={`dk${side ? " has-side" : ""}`}>
      {children}
      {side && <ChainSidebar />}
    </div>
  );
}

export function SideToggle() {
  const path = usePathname();
  const { open, toggle } = useChainsUI();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  if (!showOn(path))
    return (
      <Link href="/markets" className="dk-sidetoggle">
        <ChainIcon />
        Markets
      </Link>
    );
  return (
    <button className={`dk-sidetoggle${open ? " is-on" : ""}`} onClick={toggle} aria-pressed={open} aria-label={open ? "Hide markets" : "Show markets"}>
      <ChainIcon />
      Markets
    </button>
  );
}

function ChainIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden>
      <rect x="3" y="8" width="6" height="8" rx="1.5" />
      <rect x="15" y="8" width="6" height="8" rx="1.5" transform="rotate(12 18 12)" />
      <path d="M9 12h5" strokeDasharray="1.5 2" />
    </svg>
  );
}
