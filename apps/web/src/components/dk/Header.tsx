"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAccount, useAgentKey } from "@/lib/markets";
import { useAgentUI } from "./agentStore";
import { SideToggle } from "./ChainSidebar";
import { IAsk, ICompass, IHome, ILayers, IPlus, ISliders, IStar } from "./Icons";

const LEFT = [
  { href: "/", label: "Home", icon: IHome },
  { href: "/markets", label: "Chains", icon: ICompass },
  { href: "/ask", label: "Ask", icon: IAsk },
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

function Connect() {
  const key = useAgentKey((s) => s.key);
  const { data } = useAccount();
  const setOpen = useAgentUI((s) => s.setOpen);
  return (
    <button className={`dk-connect${key ? " is-on" : ""}`} onClick={() => setOpen(true)} title={key ? "Your agent account on Hedera testnet" : "Connect or create an agent account"}>
      <i />
      {key ? (data ? `${Number(data.tUSDC).toFixed(2)} tUSDC` : "Agent") : "Connect"}
    </button>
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
          <Connect />
        </div>
      </div>
    </header>
  );
}
