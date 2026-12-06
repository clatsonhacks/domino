import Link from "next/link";
import type { ReactNode } from "react";

/** "(label)" eyebrow, two-tone display headline, rule + lede, optional authority line. */
export function PageHead({ label, title, accent, lede, authority }: { label: string; title: ReactNode; accent?: ReactNode; lede?: ReactNode; authority?: ReactNode }) {
  return (
    <div className="dk-head">
      <div className="dk-label">
        <span className="dk-label__icon">+</span>({label})
      </div>
      <h1 className="dk-display">
        {title}
        {accent && (
          <>
            {" "}
            <em>{accent}</em>
          </>
        )}
      </h1>
      {lede && (
        <div className="dk-meta">
          <span className="dk-rule" aria-hidden>
            <i />
            <b />
          </span>
          <p className="dk-lede">{lede}</p>
        </div>
      )}
      {authority && (
        <p className="dk-authority">
          <i aria-hidden />
          {authority}
        </p>
      )}
    </div>
  );
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="dk-facts">
      {items.map(([k, v]) => (
        <div key={k} className="dk-fact">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Num({ k, v }: { k: string; v: ReactNode }) {
  return (
    <span className="dk-num">
      <span>{k}</span>
      <span>{v}</span>
    </span>
  );
}

export function Pill({ tone, children, dot = true }: { tone?: "live" | "good" | "bad" | "quiet" | "link"; children: ReactNode; dot?: boolean }) {
  return (
    <span className={`dk-pill${tone ? ` is-${tone}` : ""}`}>
      {dot && tone !== "quiet" && tone !== "link" && <i aria-hidden />}
      {children}
    </span>
  );
}

export function Footer() {
  return (
    <footer className="dk-footer">
      <div className="dk-container dk-footer__row">
        <span>Domino · prediction markets on linked events · Hedera testnet</span>
        <span style={{ display: "flex", gap: 18 }}>
          <Link href="/system">System</Link>
          <Link href="/oracle">News oracle</Link>
          <Link href="/chains">Markets on Hedera</Link>
          <Link href="/agents">Forecasters</Link>
          <Link href="/treasury">Treasury</Link>
        </span>
        <span>paid in testnet USDC, which has no value</span>
      </div>
    </footer>
  );
}
