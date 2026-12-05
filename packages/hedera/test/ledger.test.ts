import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type ChainForecast, makeCommit, makeReveal, newSalt, parseChainSpec } from "@domino/core";
import { assemble, buildLedger, consensusMs, decodeMessage, encodeMessage, makeRegister, type DominoMessage } from "../src/index.js";

const spec = parseChainSpec(
  JSON.parse(readFileSync(fileURLToPath(new URL("../../../specs/chains/fomc-2026-12.json", import.meta.url)), "utf8")),
);
const deadlineSec = Date.parse(spec.commitDeadline) / 1000;

const forecast = (agentId: string): ChainForecast => ({
  chainId: spec.id,
  agentId,
  root: { p: 0.4 },
  links: {
    dxy_up: { pGivenParent: 0.7, pGivenNotParent: 0.2 },
    btc_down: { pGivenParent: 0.6, pGivenNotParent: 0.3 },
    hbar_down: { pGivenParent: 0.8, pGivenNotParent: 0.25 },
  },
});

const RESOLVER = "0.0.900";
const accounts = { "agent-a": "0.0.101", "agent-b": "0.0.102", "agent-c": "0.0.103" };

let seq = 0;
const rec = (msg: DominoMessage, tsSec: number, payer: string) => ({
  consensus_timestamp: `${tsSec}.000000000`,
  sequence_number: ++seq,
  payer_account_id: payer,
  message: Buffer.from(encodeMessage(msg)).toString("base64"),
});

describe("message encoding", () => {
  it("round-trips and ignores foreign messages", () => {
    const m = makeRegister(spec);
    expect(decodeMessage(encodeMessage(m))).toEqual(m);
    expect(decodeMessage("hello")).toBeNull();
    expect(decodeMessage('{"type":"other"}')).toBeNull();
  });
  it("parses consensus timestamps", () => {
    expect(consensusMs("1765300000.123456789")).toBe(1765300000123);
  });
});

describe("buildLedger", () => {
  it("applies commit deadline, identity, reveal and resolver rules", () => {
    seq = 0;
    const saltA = newSalt();
    const saltB = newSalt();
    const saltC = newSalt();
    const raw = [
      rec(makeRegister(spec), deadlineSec - 3600, "0.0.1"),
      rec(makeCommit(forecast("agent-a"), saltA), deadlineSec - 60, accounts["agent-a"]),
      rec(makeCommit(forecast("agent-b"), saltB), deadlineSec - 30, accounts["agent-b"]),
      // impersonation: agent-c's commit paid by agent-a's account
      rec(makeCommit(forecast("agent-c"), saltC), deadlineSec - 20, accounts["agent-a"]),
      // late commit
      rec(makeCommit(forecast("agent-c"), saltC), deadlineSec + 1, accounts["agent-c"]),
      // duplicate commit
      rec(makeCommit(forecast("agent-a"), newSalt()), deadlineSec - 10, accounts["agent-a"]),
      rec({ type: "resolution", chainId: spec.id, nodeId: "us2y_up", resolution: { status: "resolved", happened: true, detail: "" }, evidence: [] }, deadlineSec + 4000, RESOLVER),
      // resolution from someone else is ignored
      rec({ type: "resolution", chainId: spec.id, nodeId: "dxy_up", resolution: { status: "resolved", happened: false, detail: "" }, evidence: [] }, deadlineSec + 8000, "0.0.666"),
      rec({ type: "resolution", chainId: spec.id, nodeId: "dxy_up", resolution: { status: "resolved", happened: true, detail: "" }, evidence: [] }, deadlineSec + 8000, RESOLVER),
      rec({ type: "resolution", chainId: spec.id, nodeId: "btc_down", resolution: { status: "invalid", reason: "stale print" }, evidence: [] }, deadlineSec + 9000, RESOLVER),
      // retrying an invalid node until a convenient outcome appears is rejected
      rec({ type: "resolution", chainId: spec.id, nodeId: "btc_down", resolution: { status: "resolved", happened: true, detail: "" }, evidence: [] }, deadlineSec + 9500, RESOLVER),
      // needs_review can be followed by a final resolution
      rec({ type: "resolution", chainId: spec.id, nodeId: "hbar_down", resolution: { status: "needs_review", reason: "1/2 votes" }, evidence: [] }, deadlineSec + 9600, RESOLVER),
      rec({ type: "resolution", chainId: spec.id, nodeId: "hbar_down", resolution: { status: "resolved", happened: false, detail: "" }, evidence: [] }, deadlineSec + 9700, RESOLVER),
      rec(makeReveal(forecast("agent-a"), saltA), deadlineSec + 20000, accounts["agent-a"]),
      // agent-b reveals a different forecast than committed
      rec(makeReveal({ ...forecast("agent-b"), root: { p: 0.9 } }, saltB), deadlineSec + 20000, accounts["agent-b"]),
    ];
    const ledger = buildLedger(assemble(raw), { resolverAccountId: RESOLVER, agentAccounts: accounts });

    expect(ledger.agents.map((a) => a.agentId)).toEqual(["agent-a", "agent-b"]);
    expect(ledger.agents.find((a) => a.agentId === "agent-a")!.forecast).toBeDefined();
    expect(ledger.agents.find((a) => a.agentId === "agent-b")!.forecast).toBeUndefined();
    expect(ledger.outcomes).toEqual({ us2y_up: true, dxy_up: true, hbar_down: false });
    expect(ledger.unresolved).toEqual([{ nodeId: "btc_down", reason: "invalid: stale print" }]);
    const reasons = ledger.rejected.map((r) => r.reason).join(" | ");
    expect(reasons).toContain("commit for agent-c not paid by its registered account");
    expect(reasons).toContain("late commit from agent-c");
    expect(reasons).toContain("duplicate commit from agent-a");
    expect(reasons).toContain("resolution from non-resolver 0.0.666");
    expect(reasons).toContain("node btc_down already decided");
    expect(reasons).toContain("reveal does not match commit for agent-b");
  });

  it("reassembles chunked messages", () => {
    const bytes = Buffer.from(encodeMessage(makeRegister(spec)));
    const half = Math.ceil(bytes.length / 2);
    const initial = { account_id: "0.0.1", transaction_valid_start: "1.0", nonce: 0 };
    const chunks = [bytes.subarray(0, half), bytes.subarray(half)].map((b, i) => ({
      consensus_timestamp: `${100 + i}.0`,
      sequence_number: 1 + i,
      payer_account_id: "0.0.1",
      message: b.toString("base64"),
      chunk_info: { initial_transaction_id: initial, number: i + 1, total: 2 },
    }));
    const out = assemble([chunks[1]!, chunks[0]!]);
    expect(out).toHaveLength(1);
    expect(out[0]!.message.type).toBe("register");
  });

  it("rejects a tampered register message", () => {
    const reg = makeRegister(spec);
    reg.specHash = "0".repeat(64);
    expect(() => buildLedger(assemble([rec(reg, 1, "0.0.1")]), { resolverAccountId: RESOLVER, agentAccounts: accounts })).toThrow(/hash mismatch/);
  });
});
