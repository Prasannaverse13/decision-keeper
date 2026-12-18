// Pure supersede / duplicate rules (no Forge imports; unit tested).
import type { Decision } from './types';
import { canonicalTerm, jaccard, techTerms, tokenize } from './text';

/** Terms a decision chose (in its title/summary) that it did not list as rejected. */
export function chosenTerms(d: Pick<Decision, 'title' | 'summary' | 'alternatives'>): string[] {
  const rejected = new Set(d.alternatives.flatMap((a) => techTerms(a).concat(canonicalTerm(a))));
  // Only look before "instead of / over / not" so "Postgres instead of MongoDB" chooses postgres only.
  const head = `${d.title}`.split(/\b(?:instead of|over|rather than|not|no)\b/i)[0];
  return techTerms(head).filter((t) => !rejected.has(t));
}

/** True when the candidate flips an older active decision (chooses what it rejected, rejects what it chose). */
export function isReversal(c: Pick<Decision, 'title' | 'summary' | 'alternatives'> & { reverses?: string }, old: Decision): boolean {
  if (old.status !== 'active') return false;
  const newChosen = chosenTerms(c);
  const newRejected = c.alternatives.flatMap((a) => techTerms(a).concat(canonicalTerm(a)));
  const oldChosen = chosenTerms(old);
  const oldRejected = old.alternatives.flatMap((a) => techTerms(a).concat(canonicalTerm(a)));
  const flipsIn = newChosen.some((t) => oldRejected.includes(t));
  const flipsOut = newRejected.some((t) => oldChosen.includes(t));
  if (flipsIn && flipsOut) return true;
  if (c.reverses && flipsIn) return true;
  if (c.reverses && jaccard(tokenize(c.reverses), tokenize(old.title)) >= 0.4) return true;
  return false;
}

/** Same decision seen again (same source, or near-identical title and overlapping tags). */
export function isDuplicate(c: Pick<Decision, 'title' | 'tags'>, sourceKey: string, old: Decision): boolean {
  const sim = jaccard(tokenize(c.title), tokenize(old.title));
  const sameSource = `${old.source.product}:${old.source.id}` === sourceKey;
  const tagOverlap = c.tags.some((t) => old.tags.includes(t));
  return (sameSource && sim >= 0.45) || (sim >= 0.7 && tagOverlap);
}
