// ---------------------------------------------------------------------------
// Pure command-parsing and fuzzy-matching logic for the Telegram companion.
// ---------------------------------------------------------------------------
// Deliberately dependency-free — no Deno APIs, no imports. That is what lets
// the Node/Vitest suite import and exercise this file directly rather than
// testing a re-implementation of it that could drift from what actually runs.
// ---------------------------------------------------------------------------

/**
 * Scores how well a free-text argument matches a task title, for `/done <task>`.
 *
 * Exact match beats prefix beats substring beats word overlap. Returning a
 * score rather than a boolean lets the caller refuse to act when the best match
 * is weak, which matters because the action is destructive-ish: marking the
 * wrong task complete quietly loses the student's real one.
 */
export function matchScore(needle: string, haystack: string): number {
  const n = (needle ?? '').trim().toLowerCase();
  const h = (haystack ?? '').trim().toLowerCase();
  if (!n || !h) return 0;
  if (n === h) return 1;
  if (h.startsWith(n)) return 0.9;
  if (h.includes(n)) return 0.75;

  const nWords = n.split(/\s+/).filter(Boolean);
  const hWords = new Set(h.split(/\s+/).filter(Boolean));
  if (nWords.length === 0) return 0;
  let shared = 0;
  for (const w of nWords) if (hWords.has(w)) shared++;
  return (shared / nWords.length) * 0.6;
}

/** Below this, `/done` asks the student to be more specific instead of guessing. */
export const MATCH_THRESHOLD = 0.5;

/** Splits "/done buy milk" (or "/done@OrbitBot buy milk") into command + argument. */
export function parseCommand(text: string): { command: string; argument: string } {
  const trimmed = (text ?? '').trim();
  if (!trimmed.startsWith('/')) return { command: '', argument: trimmed };
  const parts = trimmed.split(/\s+/);
  // Telegram appends @BotName when several bots share a group chat.
  const command = (parts[0] ?? '').split('@')[0]!.toLowerCase();
  return { command, argument: parts.slice(1).join(' ') };
}

/** Picks the best-matching candidate, or null when nothing clears the bar. */
export function bestMatch<T>(
  needle: string,
  candidates: T[],
  titleOf: (item: T) => string,
): { item: T; score: number } | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const c of candidates) {
    const score = matchScore(needle, titleOf(c));
    if (score > bestScore) { bestScore = score; best = c; }
  }
  if (best === null || bestScore < MATCH_THRESHOLD) return null;
  return { item: best, score: bestScore };
}
