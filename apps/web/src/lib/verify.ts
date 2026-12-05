import { canonicalJson, commitHash, sha256Hex, type ChainForecast } from "@domino/core";

/**
 * Browser-side commit verification. @domino/core's commitHash is pure (noble sha256), so the
 * bytes hashed here are exactly the ones the agents hashed: sha256(canonicalJson({forecast, salt})).
 */
export interface VerifyResult {
  computed: string;
  expected: string;
  match: boolean;
  /** Index of the first differing hex character, or -1. */
  firstMismatch: number;
  canonical: string;
}

export function verifyCommit(forecast: ChainForecast, salt: string, expected: string): VerifyResult {
  const canonical = canonicalJson({ forecast, salt });
  let computed: string;
  try {
    computed = commitHash(forecast, salt);
  } catch {
    computed = sha256Hex(canonical);
  }
  const exp = expected.trim().toLowerCase().replace(/^0x/, "");
  let firstMismatch = -1;
  for (let i = 0; i < Math.max(computed.length, exp.length); i++) {
    if (computed[i] !== exp[i]) {
      firstMismatch = i;
      break;
    }
  }
  return { computed, expected: exp, match: firstMismatch === -1, firstMismatch, canonical };
}

/** Accepts a reveal message ({type:"reveal", forecast, salt}) or {forecast, salt}. */
export function parseReveal(text: string): { forecast: ChainForecast; salt: string } | { error: string } {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return { error: `Not valid JSON: ${(e as Error).message}` };
  }
  const o = v as { forecast?: ChainForecast; salt?: string; message?: { forecast?: ChainForecast; salt?: string } };
  const src = o.forecast ? o : o.message?.forecast ? o.message : undefined;
  if (!src?.forecast || typeof src.salt !== "string") return { error: "Expected an object with `forecast` and `salt` (a reveal message)." };
  return { forecast: src.forecast, salt: src.salt };
}
