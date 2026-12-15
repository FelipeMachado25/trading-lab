/**
 * Spec section 9: never more than 30 NVIDIA requests per minute (the key allows 40), shared by the whole app.
 *
 * Model: 30 slots. Taking one marks it used now; a slot is free again 60 s after its last use.
 * Whatever the timing or concurrency, any 60-second window therefore holds at most 30 requests.
 * The real store lives in Postgres (agent_slots, see repo.ts) so it works across serverless functions;
 * this in-memory version implements the same rule for tests.
 */
export const MAX_PER_MINUTE = 30;
export const WINDOW_MS = 60_000;

export interface SlotStore {
  /** Takes a free slot. Returns false when all 30 were used in the last 60 s. */
  take(): Promise<boolean>;
}

export function memorySlots(now: () => number, slots = MAX_PER_MINUTE, windowMs = WINDOW_MS): SlotStore & { used: number[] } {
  const lastUse = Array<number>(slots).fill(-Infinity);
  const used: number[] = [];
  return {
    used,
    async take() {
      const t = now();
      let best = -1;
      for (let i = 0; i < slots; i++) if (lastUse[i] <= t - windowMs && (best < 0 || lastUse[i] < lastUse[best])) best = i;
      if (best < 0) return false;
      lastUse[best] = t;
      used.push(t);
      return true;
    },
  };
}

/** Largest number of timestamps inside any window of `windowMs` (for tests and checks). */
export function maxInWindow(times: number[], windowMs = WINDOW_MS): number {
  const s = [...times].sort((a, b) => a - b);
  let best = 0;
  for (let i = 0, j = 0; i < s.length; i++) {
    while (s[i] - s[j] >= windowMs) j++;
    best = Math.max(best, i - j + 1);
  }
  return best;
}
