// Extractor: find decisions in a block of team text.
// 1) cheap keyword filter  2) Forge LLM strict-JSON extraction (heuristic fallback)
// 3) confidence threshold  4) dedupe / supersede detection (pure helpers here,
// persistence lives in service.ts)
import type { ExtractInput, ExtractedDecision } from './types';
import { askJson } from './llm';
import { hasDecisionSignal, heuristicExtract, inferTags, jaccard, normalize, tokenize, truncate, uniq } from './text';

const SYSTEM_PROMPT = `You find engineering and business decisions in team text.
A decision is a clear choice the team agreed on, with or without a reason.
Ignore questions, ideas, proposals still under discussion, and open debates.
For each decision return:
- title: short imperative phrase naming the choice, e.g. "Use Postgres instead of MongoDB" (max 80 chars)
- summary: one or two plain sentences
- rationale: the reason given, or "" if none
- alternatives: options that were rejected, as short names, e.g. ["MongoDB"]
- tags: 1-3 lowercase topics from: database, auth, api, logging, infra, frontend, security, testing, cache, messaging, language, process, or another single word
- excerpt: the exact sentence(s) copied from the text
- confidence: 0 to 1, how sure you are this is an agreed decision
- reverses: if it explicitly reverses or replaces an earlier choice, name that earlier choice, else ""
Return JSON only, no prose: [{"title","summary","rationale","alternatives":[],"tags":[],"excerpt","confidence","reverses"}]
Return [] if there are none.`;

function sanitize(c: Partial<ExtractedDecision>, text: string): ExtractedDecision | undefined {
  const title = truncate(String(c.title || '').trim(), 100);
  if (title.length < 4) return undefined;
  const excerpt = String(c.excerpt || '').trim();
  const conf = Number(c.confidence);
  const tags = uniq(
    (Array.isArray(c.tags) ? c.tags : [])
      .map((t) => normalize(String(t)).replace(/\s+/g, '-'))
      .filter(Boolean)
      .concat(inferTags(`${title} ${excerpt}`)),
  ).slice(0, 4);
  return {
    title,
    summary: truncate(String(c.summary || excerpt || title).trim(), 400),
    rationale: truncate(String(c.rationale || '').trim(), 600),
    alternatives: uniq((Array.isArray(c.alternatives) ? c.alternatives : []).map((a) => truncate(String(a).trim(), 60)).filter(Boolean)).slice(0, 6),
    tags: tags.length ? tags : ['general'],
    // Keep the excerpt honest: if the model paraphrased, fall back to the best matching source sentence.
    excerpt: truncate(excerpt && normalize(text).includes(normalize(excerpt).slice(0, 40)) ? excerpt : bestSentence(text, title) || excerpt, 500),
    confidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0.6,
    reverses: c.reverses ? String(c.reverses).trim() || undefined : undefined,
  };
}

function bestSentence(text: string, title: string): string {
  const t = tokenize(title);
  let best = '';
  let bestScore = 0;
  for (const s of text.split(/(?<=[.!?\n])\s+/)) {
    const score = jaccard(t, tokenize(s));
    if (score > bestScore) {
      bestScore = score;
      best = s.trim();
    }
  }
  return best;
}

export interface ExtractionResult {
  candidates: ExtractedDecision[];
  usedLlm: boolean;
  skipped?: 'no-signal';
}

export async function extractCandidates(input: ExtractInput, threshold: number, model?: string): Promise<ExtractionResult> {
  const text = input.text || '';
  if (!hasDecisionSignal(text)) return { candidates: [], usedLlm: false, skipped: 'no-signal' };

  const header = input.title ? `Title: ${input.title}\n` : '';
  const llm = await askJson<Partial<ExtractedDecision>[]>(SYSTEM_PROMPT, `${header}Text:\n<<<\n${truncate(text, 12000)}\n>>>`, model);
  let candidates: ExtractedDecision[];
  let usedLlm = false;
  if (llm.ok && Array.isArray(llm.value)) {
    usedLlm = true;
    candidates = llm.value.map((c) => sanitize(c, text)).filter((c): c is ExtractedDecision => Boolean(c));
  } else {
    candidates = heuristicExtract(text).map((c) => sanitize(c, text)).filter((c): c is ExtractedDecision => Boolean(c));
  }
  return { candidates: candidates.filter((c) => c.confidence >= threshold), usedLlm };
}

export { chosenTerms, isReversal, isDuplicate } from './rules';
