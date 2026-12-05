import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Domino } from "./domino.js";
import { agentSummaries, chainView, type ChainView } from "./readmodel.js";
import type { DataStore } from "./store.js";

export interface ApiDeps {
  domino: Domino;
  store: DataStore;
  resolverAccountId: string;
  graderAccountId: string;
  registryTopic?: string;
  network: string;
  /** Optional treasury status provider (Bloxchain Account + PayoutVault). */
  treasury?: () => Promise<unknown>;
  log?: (msg: string) => void;
}

/**
 * Read-only JSON API for the dashboard, plus a server-sent-events stream that pushes a
 * compact chain summary whenever a topic grows. No writes: every state change goes
 * through HCS from the operator CLI or daemon.
 */
export function createApi(deps: ApiDeps) {
  const views = new Map<string, { at: number; view: ChainView }>();

  async function view(chainId: string): Promise<ChainView> {
    const hit = views.get(chainId);
    if (hit && Date.now() - hit.at < 3000) return hit.view;
    const [{ entry, records, ledger }, directory, round] = await Promise.all([
      deps.domino.ledger(chainId),
      deps.domino.directory(),
      deps.store.round(chainId),
    ]);
    const v = chainView({
      entry,
      records,
      ledger,
      directory,
      round,
      resolverAccountId: deps.resolverAccountId,
      graderAccountId: deps.graderAccountId,
    });
    views.set(chainId, { at: Date.now(), view: v });
    return v;
  }

  async function allViews(): Promise<ChainView[]> {
    const chains = await deps.store.chains();
    const out: ChainView[] = [];
    for (const c of chains) {
      try {
        out.push(await view(c.chainId));
      } catch (e) {
        deps.log?.(`view ${c.chainId}: ${(e as Error).message}`);
      }
    }
    return out;
  }

  const listItem = (v: ChainView) => ({
    chainId: v.chainId,
    title: v.title,
    topicId: v.topicId,
    phase: v.phase,
    commitDeadline: v.commitDeadline,
    nodes: v.nodes.map((n) => ({ id: n.id, label: n.label, status: n.status, outcome: n.outcome, window: n.window })),
    agents: v.agents.length,
    revealed: v.agents.filter((a) => a.revealed).length,
    probabilities: v.consensus?.frames.at(-1)?.probabilities,
    lastSeq: v.timeline.at(-1)?.seq ?? 0,
  });

  const routes: [RegExp, (m: RegExpMatchArray, url: URL) => Promise<unknown>][] = [
    [/^\/api\/health$/, async () => ({ ok: true, network: deps.network, registryTopic: deps.registryTopic })],
    [/^\/api\/chains$/, async () => (await allViews()).map(listItem)],
    [/^\/api\/chains\/([a-z0-9_-]+)$/, async (m) => view(m[1]!)],
    [
      /^\/api\/chains\/([a-z0-9_-]+)\/timeline$/,
      async (m, url) => {
        const after = Number(url.searchParams.get("after") ?? 0);
        return (await view(m[1]!)).timeline.filter((t) => t.seq > after);
      },
    ],
    [/^\/api\/agents$/, async () => agentSummaries(await allViews(), await deps.domino.directory())],
    [
      /^\/api\/agents\/([a-z0-9_-]+)$/,
      async (m) => {
        const all = await allViews();
        const s = agentSummaries(all, await deps.domino.directory()).find((a) => a.agentId === m[1]);
        if (!s) throw Object.assign(new Error("unknown agent"), { status: 404 });
        const chains = all
          .filter((v) => v.agents.some((a) => a.agentId === m[1]))
          .map((v) => ({ ...listItem(v), agent: v.agents.find((a) => a.agentId === m[1]) }));
        return { ...s, chains };
      },
    ],
    [
      /^\/api\/trades$/,
      async () =>
        (await allViews()).flatMap((v) => v.trades.map((t) => ({ ...t, topicId: v.topicId, chainTitle: v.title }))),
    ],
    [/^\/api\/treasury$/, async () => (deps.treasury ? deps.treasury() : { configured: false })],
  ];

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    if (req.method !== "GET") return void res.writeHead(405).end();
    const url = new URL(req.url ?? "/", "http://localhost");

    if (url.pathname === "/api/stream") return stream(res);

    for (const [re, fn] of routes) {
      const m = url.pathname.match(re);
      if (!m) continue;
      try {
        const body = await fn(m, url);
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(body, (_k, val) => (typeof val === "bigint" ? val.toString() : val)));
      } catch (e) {
        const status = (e as { status?: number }).status ?? (/unknown chain/.test((e as Error).message) ? 404 : 500);
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: (e as Error).message }));
      }
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "not found" }));
  }

  /** SSE: emits `chain` events with the list item whenever a chain's last sequence number changes. */
  function stream(res: ServerResponse) {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    const last = new Map<string, number>();
    let closed = false;
    const push = async () => {
      if (closed) return;
      try {
        for (const v of await allViews()) {
          const seq = v.timeline.at(-1)?.seq ?? 0;
          if (last.get(v.chainId) === seq) continue;
          last.set(v.chainId, seq);
          res.write(`event: chain\ndata: ${JSON.stringify(listItem(v))}\n\n`);
        }
        res.write(`: ping ${Date.now()}\n\n`);
      } catch (e) {
        res.write(`event: error\ndata: ${JSON.stringify({ error: (e as Error).message })}\n\n`);
      }
    };
    void push();
    const timer = setInterval(push, 4000);
    res.on("close", () => {
      closed = true;
      clearInterval(timer);
    });
  }

  return createServer((req, res) => void handle(req, res));
}
