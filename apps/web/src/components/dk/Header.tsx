"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { shortAddr, useAgentKey } from "@/lib/markets";
import { connectWallet, disconnectWallet, useWallet, useWalletInfo, watchWallet } from "@/lib/wallet";
import { useAgentUI } from "./agentStore";
import { SideToggle } from "./ChainSidebar";
import { IAsk, IHome, ILayers, IPlus, ISliders, IStar } from "./Icons";

const LEFT = [
  { href: "/", label: "Home", icon: IHome },
  { href: "/ask", label: "Ask", icon: IAsk },
  { href: "/oracle", label: "Oracle", icon: IStar },
];
const RIGHT = [
  { href: "/create", label: "Create", icon: IPlus },
  { href: "/portfolio", label: "Portfolio", icon: ILayers },
  { href: "/system", label: "System", icon: ISliders },
];

function NavLink({ href, label, icon: Icon, on }: { href: string; label: string; icon: (p: object) => React.ReactElement; on: boolean }) {
  return (
    <Link href={href} className={`dk-nav__link${on ? " is-on" : ""}`} aria-current={on ? "page" : undefined}>
      <Icon />
      {label}
    </Link>
  );
}

function Agent() {
  const key = useAgentKey((s) => s.key);
  const setOpen = useAgentUI((s) => s.setOpen);
  return (
    <button className={`dk-connect${key ? " is-on" : ""}`} onClick={() => setOpen(true)} title="The Domino agent: ask, draft markets, or let it trade inside your limits">
      <i />
      Agent
    </button>
  );
}

/** MetaMask (any injected wallet) on Hedera testnet: the default way to trade. Click it for the menu. */
function Wallet() {
  const { address, busy, error, set } = useWallet();
  const { data } = useWalletInfo();
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => watchWallet(), []);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menu]);
  return (
    <span className="dk-walletbox" ref={box}>
      {address ? (
        <button className="dk-connect is-on is-wallet" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)} title={`${address} on Hedera testnet`}>
          <i />
          {data ? `${data.usdc.toFixed(2)} USDC` : shortAddr(address)}
        </button>
      ) : (
        <button className="dk-connect is-wallet" disabled={busy} onClick={() => void connectWallet()} title="Connect MetaMask on Hedera testnet">
          <i />
          {busy ? "Check MetaMask…" : "Connect wallet"}
        </button>
      )}
      {address && menu && (
        <span className="dk-walletmenu" role="menu">
          <span className="dk-walletmenu__addr dk-mono">{shortAddr(address)} · hedera testnet</span>
          <Link href="/portfolio" role="menuitem" onClick={() => setMenu(false)}>
            Portfolio and positions
          </Link>
          <a href={`https://hashscan.io/testnet/account/${address}`} target="_blank" rel="noreferrer" role="menuitem" onClick={() => setMenu(false)}>
            View on HashScan ↗
          </a>
          <button
            role="menuitem"
            className="is-danger"
            onClick={() => {
              setMenu(false);
              void disconnectWallet();
            }}
          >
            Disconnect
          </button>
        </span>
      )}
      {error && (
        <span className="dk-walletbox__err" role="alert">
          {error}
          <button aria-label="Dismiss" onClick={() => set({ error: null })}>
            ×
          </button>
        </span>
      )}
    </span>
  );
}

export default function Header() {
  const path = usePathname();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 20);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  const isOn = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <>
    <header className={`dk-header${scrolled ? " is-scrolled" : ""}`}>
      <div className="dk-header__row">
        <div className="dk-header__left">
          <Link href="/" className="dk-wordmark" aria-label="Domino, home">
            <b>Dom</b>
            <span>ino</span>
          </Link>
          <SideToggle />
        </div>
        <nav className="dk-nav" aria-label="Main">
          <div className="dk-nav__group">
            {LEFT.map((l, i) => (
              <span key={l.href} style={{ display: "contents" }}>
                {i > 0 && <span className="dk-nav__sep" />}
                <NavLink {...l} on={isOn(l.href)} />
              </span>
            ))}
          </div>
          <Link href="/" className="dk-nav__brand" aria-label="Domino">
            <IStar />
          </Link>
          <div className="dk-nav__group">
            {RIGHT.map((l, i) => (
              <span key={l.href} style={{ display: "contents" }}>
                {i > 0 && <span className="dk-nav__sep" />}
                <NavLink {...l} on={isOn(l.href)} />
              </span>
            ))}
          </div>
        </nav>
        <div className="dk-header__right">
          <span className="dk-net">TESTNET</span>
          <Agent />
          <Wallet />
        </div>
      </div>
    </header>
      {/* phones: the top navigation is hidden, so every page is one tap away at the bottom */}
      <nav className="dk-tabbar" aria-label="Main">
        {[...LEFT, ...RIGHT].map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} className={isOn(href) ? "is-on" : undefined} aria-current={isOn(href) ? "page" : undefined}>
            <Icon />
            <span>{label}</span>
          </Link>
        ))}
      </nav>
    </>
  );
}
