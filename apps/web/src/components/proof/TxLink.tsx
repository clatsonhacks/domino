import { cn } from "@/lib/cn";
import { basescan, hashscan } from "@/lib/explorers";
import { fmtHash } from "@/lib/format";
import { ArrowUpRight, HbarGlyph } from "../primitives/Glyphs";

/** Explorer link. Hedera links carry the ℏ glyph, Base links Base blue. */
export function TxLink({
  chain,
  kind,
  value,
  label,
  status,
  baseUrl,
  className,
}: {
  chain: "hedera" | "base";
  kind: "tx" | "address" | "topic" | "account";
  value: string;
  label?: string;
  status?: "ok" | "reverted";
  baseUrl?: string;
  className?: string;
}) {
  const href =
    chain === "base"
      ? kind === "tx"
        ? basescan.tx(value, baseUrl)
        : basescan.address(value, baseUrl)
      : kind === "topic"
        ? hashscan.topic(value)
        : kind === "account"
          ? hashscan.account(value)
          : hashscan.tx(value);
  const text = label ?? (value.startsWith("0x") ? fmtHash(value, 4, 4) : value);
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "inline-flex shrink-0 items-center gap-1 data-sm underline-offset-2 hover:underline",
        chain === "base" ? "text-base" : "text-bone-200",
        status === "reverted" && "line-through decoration-no-400",
        className,
      )}
      aria-label={`${text} on ${chain === "base" ? "BaseScan" : "HashScan"}${status === "reverted" ? " (reverted)" : ""}`}
    >
      {chain === "hedera" && <HbarGlyph className="text-fg-400" />}
      {status === "reverted" && <span aria-hidden className="size-1.5 rounded-full bg-no-400" />}
      {text}
      <ArrowUpRight />
    </a>
  );
}
