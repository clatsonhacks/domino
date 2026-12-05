"use client";

import { useEffect, useRef, useState } from "react";
import { frameAt, hopsFrom, isResolvedState, type ReplayNode } from "@/lib/derive";
import { topple } from "@/lib/motion";
import type { NodeState, ProbabilityFrame } from "@/lib/types";

export interface Pulse {
  key: number;
  parentId: string;
  childId: string;
  delayMs: number;
  /** Opacity of the trail: decays 0.15 per hop. */
  strength: number;
}

export interface SequencerOutput {
  states: Record<string, NodeState>;
  probabilities?: Record<string, number>;
  deltas: Record<string, { value: number; key: number }>;
  pulses: Pulse[];
  /** Node currently toppling/striking (for the live region and the stage shake). */
  active?: { nodeId: string; outcome: boolean; key: number };
  /** Which nodes should animate their state change. */
  motionFor(nodeId: string): "topple" | "settle";
  /** Fires once per played resolution, after the last hop. */
  lastCompleted?: { nodeId: string; outcome: boolean; key: number; deltas: Record<string, number> };
}

interface QueuedEvent {
  nodeId: string;
  state: NodeState;
  seq: number;
}

/**
 * Drives The Topple. Resolutions that appear while `animate` is on are queued and played one
 * at a time: the tile falls (or is struck), a pulse runs down each outgoing rail with a 140ms
 * stagger per hop, and each downstream probability rolls on pulse arrival with a delta chip.
 * When `animate` is off (dragging the scrubber, first paint, reduced motion) state jumps.
 */
export function useToppleSequencer(args: {
  nodes: ReplayNode[];
  topology: { id: string; parent: string | null }[];
  frames?: ProbabilityFrame[];
  probabilities?: Record<string, number>;
  animate: boolean;
  reduceMotion: boolean;
}): SequencerOutput {
  const { nodes, topology, frames, probabilities, animate, reduceMotion } = args;
  const target = Object.fromEntries(nodes.map((n) => [n.id, n.state])) as Record<string, NodeState>;
  const targetKey = nodes.map((n) => `${n.id}:${n.state}`).join("|") + "#" + JSON.stringify(probabilities ?? null);

  const [states, setStates] = useState<Record<string, NodeState>>(target);
  const [probs, setProbs] = useState<Record<string, number> | undefined>(probabilities);
  const [deltas, setDeltas] = useState<Record<string, { value: number; key: number }>>({});
  const [pulses, setPulses] = useState<Pulse[]>([]);
  const [active, setActive] = useState<SequencerOutput["active"]>();
  const [lastCompleted, setLastCompleted] = useState<SequencerOutput["lastCompleted"]>();
  const animating = useRef<Set<string>>(new Set());

  const statesRef = useRef(states);
  statesRef.current = states;
  const probsRef = useRef(probs);
  probsRef.current = probs;
  const queue = useRef<QueuedEvent[]>([]);
  const playing = useRef(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const keyRef = useRef(1);
  const latest = useRef({ target, probabilities, frames, topology });
  latest.current = { target, probabilities, frames, topology };

  const clearTimers = () => {
    for (const t of timers.current) clearTimeout(t);
    timers.current = [];
  };
  const later = (ms: number, fn: () => void) => {
    timers.current.push(setTimeout(fn, ms));
  };

  useEffect(() => () => clearTimers(), []);

  useEffect(() => {
    const cur = statesRef.current;
    if (!animate || reduceMotion) {
      // Jump. Under reduced motion we still show delta chips for the newest resolution.
      clearTimers();
      queue.current = [];
      playing.current = false;
      animating.current.clear();
      setPulses([]);
      setActive(undefined);
      if (reduceMotion && animate) {
        const changed = nodes.filter((n) => isResolvedState(n.state) && cur[n.id] !== n.state);
        if (changed.length && probabilities && probsRef.current) {
          const d: Record<string, { value: number; key: number }> = {};
          for (const [id, v] of Object.entries(probabilities)) {
            const before = probsRef.current[id];
            if (before !== undefined && Math.abs(v - before) >= 0.005 && !nodes.find((n) => n.id === id && isResolvedState(n.state))) {
              d[id] = { value: v - before, key: keyRef.current++ };
            }
          }
          setDeltas(d);
          const last = changed[changed.length - 1]!;
          setLastCompleted({ nodeId: last.id, outcome: last.state === "resolved_yes", key: keyRef.current++, deltas: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.value])) });
          later(topple.chipHoldMs, () => setDeltas({}));
        }
      } else {
        setDeltas({});
      }
      setStates(target);
      setProbs(probabilities);
      return;
    }

    // Non-resolution changes apply now; resolutions get queued.
    const next = { ...cur };
    let queuedAny = false;
    for (const n of nodes) {
      const was = cur[n.id];
      const becameTerminal = (isResolvedState(n.state) || n.state === "invalid") && was !== n.state;
      const inQueue = queue.current.some((q) => q.nodeId === n.id);
      if (becameTerminal && was !== undefined && !animating.current.has(n.id)) {
        if (!inQueue) {
          queue.current.push({ nodeId: n.id, state: n.state, seq: n.resolutionSeq ?? 0 });
          queuedAny = true;
        }
      } else if (!becameTerminal && !animating.current.has(n.id) && !inQueue) {
        next[n.id] = n.state;
      }
    }
    queue.current.sort((a, b) => a.seq - b.seq);
    setStates(next);
    if (!queuedAny && !playing.current && queue.current.length === 0) setProbs(probabilities);
    if (!playing.current) playNext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, animate, reduceMotion]);

  function playNext() {
    const ev = queue.current.shift();
    if (!ev) {
      playing.current = false;
      setActive(undefined);
      setProbs(latest.current.probabilities);
      setStates((s) => ({ ...s, ...latest.current.target }));
      return;
    }
    playing.current = true;
    const key = keyRef.current++;
    const outcome = ev.state === "resolved_yes";
    animating.current.add(ev.nodeId);
    setActive({ nodeId: ev.nodeId, outcome, key });
    setStates((s) => ({ ...s, [ev.nodeId]: ev.state }));

    const after = frameAt(latest.current.frames, ev.seq)?.probabilities ?? latest.current.probabilities;
    const before = probsRef.current;
    const fallMs = ev.state === "resolved_yes" ? topple.anticipateMs + topple.fallMs : topple.anticipateMs + topple.strikeMs;
    const hops = hopsFrom(latest.current.topology, ev.nodeId);
    const parentOf = Object.fromEntries(latest.current.topology.map((n) => [n.id, n.parent]));
    const maxHop = Math.max(0, ...Object.values(hops));
    const newPulses: Pulse[] = [];
    const finalDeltas: Record<string, number> = {};

    // The resolved node itself settles at once.
    if (after) setProbs((p) => ({ ...(p ?? after), [ev.nodeId]: after[ev.nodeId] ?? (outcome ? 1 : 0) }));

    for (const [id, hop] of Object.entries(hops)) {
      if (hop === 0) continue;
      const delay = fallMs + (hop - 1) * (topple.hopMs + topple.staggerMs);
      const parent = parentOf[id];
      if (parent) newPulses.push({ key: keyRef.current++, parentId: parent, childId: id, delayMs: delay, strength: Math.max(0.25, 1 - 0.15 * (hop - 1)) });
      later(delay + topple.hopMs, () => {
        if (!after) return;
        const v = after[id];
        if (v === undefined) return;
        const b = before?.[id];
        setProbs((p) => ({ ...(p ?? after), [id]: v }));
        if (b !== undefined && Math.abs(v - b) >= 0.005) {
          finalDeltas[id] = v - b;
          const k = keyRef.current++;
          setDeltas((d) => ({ ...d, [id]: { value: v - b, key: k } }));
          later(topple.chipHoldMs, () => setDeltas((d) => (d[id]?.key === k ? Object.fromEntries(Object.entries(d).filter(([x]) => x !== id)) : d)));
        }
      });
    }
    setPulses(newPulses);
    const total = fallMs + Math.max(0, maxHop - 1) * (topple.hopMs + topple.staggerMs) + (maxHop > 0 ? topple.hopMs : 0) + 200;
    later(total, () => {
      animating.current.delete(ev.nodeId);
      setPulses([]);
      setLastCompleted({ nodeId: ev.nodeId, outcome, key, deltas: { ...finalDeltas } });
      playNext();
    });
  }

  return {
    states,
    probabilities: probs,
    deltas,
    pulses,
    active,
    lastCompleted,
    motionFor: (id) => (active?.nodeId === id ? "topple" : "settle"),
  };
}
