"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";

/**
 * Per-digit odometer. Each digit is a vertical 0–9 strip translated with spring.number;
 * non-digit characters swap instantly. Under reduced motion: instant swap with a tint flash.
 */
export function NumberRoll({
  value,
  format,
  className,
  flashOnChange = false,
}: {
  value: number;
  format: (n: number) => string;
  className?: string;
  flashOnChange?: boolean;
}) {
  const text = format(value);
  const reduce = useReducedMotion();
  const prev = useRef(text);
  const [flashKey, setFlashKey] = useState(0);
  useEffect(() => {
    if (prev.current !== text) {
      prev.current = text;
      if (flashOnChange || reduce) setFlashKey((k) => k + 1);
    }
  }, [text, flashOnChange, reduce]);

  const chars = text.split("");
  return (
    <span className={cn("relative inline-flex tnum", className)} aria-label={text} role="text">
      {flashKey > 0 && <span key={flashKey} aria-hidden className="absolute -inset-x-1 inset-y-0 rounded-[2px] animate-flash" />}
      {chars.map((c, i) => {
        const key = `${chars.length - i}`; // align from the right so digits keep their slot
        if (!/\d/.test(c) || reduce) {
          return (
            <span key={key} aria-hidden className="relative">
              {c}
            </span>
          );
        }
        return <Digit key={key} d={Number(c)} />;
      })}
    </span>
  );
}

function Digit({ d }: { d: number }) {
  return (
    <span aria-hidden className="relative inline-block h-[1em] overflow-hidden leading-none" style={{ width: "0.62em" }}>
      <span className="invisible">0</span>
      <motion.span
        className="absolute left-0 top-0 flex flex-col"
        initial={false}
        animate={{ y: `${-d * 10}%` }}
        transition={spring.number}
      >
        {Array.from({ length: 10 }, (_, i) => (
          <span key={i} className="block h-[1em] leading-none">
            {i}
          </span>
        ))}
      </motion.span>
    </span>
  );
}
