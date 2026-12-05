"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/** Wall clock that ticks every `ms` (default 1s). Returns 0 during SSR to avoid hydration drift. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

const mq = "(prefers-reduced-motion: reduce)";

/** Reduced-motion preference (live). */
export function useReducedMotionPref(): boolean {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window === "undefined") return () => {};
      const m = window.matchMedia(mq);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => (typeof window === "undefined" ? false : window.matchMedia(mq).matches),
    () => false,
  );
}

/** Element width via ResizeObserver. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e?.contentRect.width ?? 0));
    ro.observe(el);
    setW(el.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Previous value of a prop across renders. */
export function usePrevious<T>(v: T): T | undefined {
  const ref = useRef<T | undefined>(undefined);
  const prev = ref.current;
  useEffect(() => {
    ref.current = v;
  }, [v]);
  return prev;
}

/** Copy to clipboard with a transient "copied" flag. */
export function useCopy(timeout = 1200): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(t.current), []);
  return [
    copied,
    (text: string) => {
      void navigator.clipboard?.writeText(text).then(() => {
        setCopied(true);
        clearTimeout(t.current);
        t.current = setTimeout(() => setCopied(false), timeout);
      });
    },
  ];
}
