// Pure text helpers. No Forge imports, so this file is unit tested with node:test.
import type { Decision, ExtractedDecision, Severity, WorkItem } from './types';

const STOPWORDS = new Set(
  (
    'a an and are as at be been but by can could did do does for from had has have how i if in into is it its ' +
    'of on or our out over should so than that the their them then there these they this to too us use used using ' +
    'was we were what when where which while who why will with would you your about after all also any because ' +
    'before being both each few more most not only other same some such up very just new add adds adding make ' +
    'need needs please let lets one two get got via per vs'
  ).split(' '),
);

/** Words that suggest a team decision is present. Cheap pre-filter before any LLM call. */
export const SIGNAL_PATTERNS: RegExp[] = [
  /\bdecided\b/i,
  /\bdecision\b/i,
  /\bwe will\b/i,
  /\bwe'll\b/i,
  /\bwe chose\b/i,
  /\bwe choose\b/i,
  /\bchose\b/i,
  /\bgoing with\b/i,
  /\bgo with\b/i,
  /\bagreed\b/i,
  /\binstead of\b/i,
  /\bdropping\b/i,
  /\bdropped\b/i,
  /\bADR\b/,
  /\bwe use\b/i,
  /\bwe do not\b/i,
  /\bwe don't\b/i,
  /\bno (?:more|custom)\b/i,
  /\bover\b.+\bbecause\b/i,
  /\bstandardi[sz]e on\b/i,
  /\bmust (?:use|not)\b/i,
  /\bonly\b.+\ballowed\b/i,
];

export function hasDecisionSignal(text: string): boolean {
  if (!text || text.trim().length < 20) return false;
  return SIGNAL_PATTERNS.some((p) => p.test(text));
}

export function normalize(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[`*_>#~]/g, ' ')
    .replace(/[^a-z0-9+.#/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(s: string): string[] {
  return normalize(s)
    .split(' ')
    .map((t) => t.replace(/^[.\-/]+|[.\-/]+$/g, ''))
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export function uniq<T>(xs: T[]): T[] {
  return Array.from(new Set(xs));
}

export function jaccard(a: string[], b: string[]): number {
  const A = new Set(a);
  const B = new Set(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Stable short hash (FNV-1a, 32 bit, base36). */
export function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function decisionId(sourceId: string, title: string): string {
  return `dk_${hash(`${sourceId}|${normalize(title)}`)}${hash(normalize(title)).slice(0, 3)}`;
}

export function truncate(s: string, n: number): string {
  if (!s) return '';
  return s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`;
}

// ---------------------------------------------------------------------------
// Document format conversion
// ---------------------------------------------------------------------------

interface AdfNode {
  type?: string;
  text?: string;
  content?: AdfNode[];
  attrs?: Record<string, unknown>;
}

/** Atlassian Document Format (Jira descriptions/comments) to plain text. */
export function adfToText(node: unknown): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  const n = node as AdfNode;
  const BLOCK = new Set(['paragraph', 'heading', 'listItem', 'blockquote', 'codeBlock', 'tableRow', 'rule']);
  let out = '';
  if (n.type === 'text' && n.text) out += n.text;
  if (n.type === 'hardBreak') out += '\n';
  if (n.type === 'mention' && n.attrs?.text) out += String(n.attrs.text);
  if (n.type === 'inlineCard' && n.attrs?.url) out += String(n.attrs.url);
  if (Array.isArray(n.content)) out += n.content.map(adfToText).join(n.type === 'tableRow' ? ' | ' : '');
  if (n.type && BLOCK.has(n.type)) out += '\n';
  return out;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** Confluence storage format (XHTML) to plain text, keeping sentence boundaries. */
export function htmlToText(html: string): string {
  if (!html) return '';
  return html
    .replace(/<ac:structured-macro[\s\S]*?<\/ac:structured-macro>/gi, (m) =>
      m.replace(/<ac:parameter[\s\S]*?<\/ac:parameter>/gi, ' '),
    )
    .replace(/<(br|\/p|\/h[1-6]|\/li|\/tr|\/blockquote|\/div)[^>]*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#?\w+);/g, (_, e: string) => ENTITIES[e] ?? ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

// ---------------------------------------------------------------------------
// Tag inference (used to tag decisions and to find drift candidates fast)
// ---------------------------------------------------------------------------

const TAG_RULES: Array<[string, RegExp]> = [
  ['database', /\b(postgres(?:ql)?|mongo(?:db)?|mysql|sqlite|dynamo(?:db)?|redis|database|db|cassandra|sql|nosql|orm|schema)\b/i],
  ['auth', /\b(auth\w*|oauth|sso|saml|password\w*|login|jwt|session\w*|credential\w*|identity|mfa|2fa)\b/i],
  ['api', /\b(rest(?:ful)?|graphql|grpc|api|endpoint\w*|openapi|swagger|webhook\w*)\b/i],
  ['logging', /\b(log(?:s|ging)?|structured json|observability|tracing|metrics|telemetry|datadog|splunk)\b/i],
  ['infra', /\b(kubernetes|k8s|docker|terraform|aws|gcp|azure|lambda|serverless|deploy\w*|infra\w*|ci\/cd|pipeline)\b/i],
  ['frontend', /\b(react|vue|angular|svelte|css|tailwind|frontend|ui kit|design system)\b/i],
  ['security', /\b(security|encrypt\w*|secret\w*|vulnerab\w*|pii|gdpr|compliance)\b/i],
  ['testing', /\b(test\w*|jest|cypress|playwright|qa|coverage)\b/i],
  ['cache', /\b(cache|caching|memcached|cdn)\b/i],
  ['messaging', /\b(kafka|rabbitmq|sqs|queue|pub\/?sub|event bus)\b/i],
  ['language', /\b(typescript|javascript|python|golang|go lang|java|kotlin|rust)\b/i],
  ['process', /\b(sprint|standup|release cadence|code review|branching|trunk|gitflow)\b/i],
];

export function inferTags(text: string): string[] {
  const tags: string[] = [];
  for (const [tag, re] of TAG_RULES) if (re.test(text)) tags.push(tag);
  return tags;
}

/** Technology / option names mentioned in a text: used for "rejected alternative" matching. */
const TECH_TERMS = [
  'postgres', 'postgresql', 'mongodb', 'mongo', 'mysql', 'redis', 'dynamodb', 'sqlite', 'cassandra',
  'graphql', 'rest', 'grpc', 'soap', 'oauth', 'saml', 'password', 'passwords', 'jwt', 'session', 'sessions',
  'kafka', 'rabbitmq', 'sqs', 'kubernetes', 'docker', 'lambda', 'terraform', 'react', 'vue', 'angular',
  'json', 'plaintext', 'plain text', 'printf', 'console.log', 'xml', 'yaml', 'memcached', 'elasticsearch',
];

export function techTerms(text: string): string[] {
  const t = ` ${normalize(text)} `;
  return uniq(TECH_TERMS.filter((term) => t.includes(` ${term} `) || t.includes(` ${term}s `)).map(canonicalTerm));
}

export function canonicalTerm(term: string): string {
  const t = normalize(term);
  if (t.startsWith('postgres')) return 'postgres';
  if (t.startsWith('mongo')) return 'mongodb';
  if (t === 'passwords' || t === 'password') return 'password';
  if (t === 'sessions') return 'session';
  if (t === 'plain text') return 'plaintext';
  return t;
}

// ---------------------------------------------------------------------------
// Heuristic extractor (fallback when Forge LLM is unavailable, and a cheap
// first pass that the LLM output is merged with)
// ---------------------------------------------------------------------------

const DECISION_SENTENCE = [
  /\b(?:we|the team|team)\s+(?:have\s+)?(?:decided|agreed|chose|will use|will standardi[sz]e on|are going with|went with)\b/i,
  /\bdecision\s*[:\-]/i,
  /\bwe use\b.+\b(?:instead of|over|not)\b/i,
  /\b(?:use|using)\s+\S+.*\binstead of\b/i,
  /\b(?:no|never)\s+custom\b/i,
  /\bwe (?:do not|don't|will not|won't)\s+(?:use|build|store|allow)\b/i,
  /\bdropping\b/i,
  /\bonly\b.+\b(?:allowed|permitted)\b/i,
  /\bmust (?:use|be|not)\b/i,
];

const OPTION_AFTER = /\b(?:instead of|over|rather than|not|no|dropping|replacing|drop)\s+([A-Za-z0-9.+#/ -]{2,40}?)(?=[,.;:)]|\s+(?:because|since|as|for|and|but|which)\b|$)/gi;

function splitSentences(text: string): string[] {
  return text
    .replace(/\n+/g, '. ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replace(/^[-*•\s]+/, '').trim())
    .filter((s) => s.length > 12 && s.length < 600);
}

function titleCase(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim().replace(/[.:;,]+$/, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function deriveTitle(sentence: string): string {
  let s = sentence
    .replace(/^(?:decision|adr[- ]?\d*)\s*[:\-]\s*/i, '')
    // "Agreed in standup: we will ..." -> "we will ..."
    .replace(/^[A-Za-z ]{3,40}:\s+(?=(?:we|the team)\b)/i, '')
    .replace(/^(?:so,?\s+)?(?:we|the team)\s+(?:have\s+)?(?:decided|agreed)\s+(?:to\s+|that\s+we\s+will\s+|that\s+|on\s+)?/i, '')
    // "we chose REST ..." / "we are going with REST ..." -> "Use REST ..."
    .replace(/^(?:we|the team)\s+(?:chose|choose|are going with|went with|picked)\s+(?!to\b)/i, 'Use ')
    .replace(/^(?:we|the team)\s+(?:will|chose to)\s+/i, '')
    .replace(/\s+because\b.*$/i, '')
    .replace(/\s+since\b.*$/i, '');
  if (s.length > 90) s = s.slice(0, 90).replace(/\s+\S*$/, '');
  return titleCase(s);
}

function rationaleOf(sentence: string, next?: string): string {
  const m = sentence.match(/\b(?:because|since|so that|as)\b\s+(.+)$/i);
  if (m) return titleCase(m[1]);
  if (next && /\b(?:because|reason|this (?:gives|keeps|avoids|means)|so that)\b/i.test(next)) return titleCase(next);
  return '';
}

export function heuristicExtract(text: string): ExtractedDecision[] {
  const sentences = splitSentences(text);
  const out: ExtractedDecision[] = [];
  const seen = new Set<string>();
  sentences.forEach((s, i) => {
    if (/\?\s*$/.test(s)) return; // questions are not decisions
    if (/\b(?:maybe|should we|what if|proposal|could we|thinking about)\b/i.test(s)) return;
    if (!DECISION_SENTENCE.some((re) => re.test(s))) return;
    const title = deriveTitle(s);
    if (title.length < 6) return;
    const key = normalize(title);
    if (seen.has(key)) return;
    seen.add(key);
    const alternatives: string[] = [];
    for (const m of s.matchAll(OPTION_AFTER)) {
      const alt = m[1].trim().replace(/^(?:a|an|the|any)\s+/i, '');
      if (alt && alt.split(' ').length <= 5) alternatives.push(titleCase(alt));
    }
    const rationale = rationaleOf(s, sentences[i + 1]);
    const strong = /\b(?:decided|agreed|decision|ADR)\b/i.test(s);
    out.push({
      title,
      summary: titleCase(s),
      rationale,
      alternatives: uniq(alternatives),
      tags: inferTags(s + ' ' + rationale),
      excerpt: s,
      confidence: Math.min(0.95, (strong ? 0.72 : 0.62) + (rationale ? 0.1 : 0) + (alternatives.length ? 0.05 : 0)),
    });
  });
  return out;
}

// ---------------------------------------------------------------------------
// Keyword ranking + heuristic drift
// ---------------------------------------------------------------------------

export function decisionText(d: Pick<Decision, 'title' | 'summary' | 'rationale' | 'alternatives' | 'tags'> & { source?: { excerpt?: string } }): string {
  return [d.title, d.summary, d.rationale, (d.alternatives || []).join(' '), (d.tags || []).join(' '), d.source?.excerpt || ''].join(' ');
}

export function decisionTokens(d: Parameters<typeof decisionText>[0]): string[] {
  return uniq(tokenize(decisionText(d)));
}

/** Score how relevant a decision is to a query or a work item. */
export function relevance(queryTokens: string[], d: Decision): number {
  if (!queryTokens.length) return 0;
  const titleT = new Set(tokenize(d.title));
  const tagT = new Set((d.tags || []).map((t) => normalize(t)));
  const altT = new Set(tokenize((d.alternatives || []).join(' ')));
  const bodyT = new Set(decisionTokens(d));
  let score = 0;
  for (const q of queryTokens) {
    if (titleT.has(q)) score += 3;
    if (tagT.has(q)) score += 2.5;
    if (altT.has(q)) score += 2;
    if (bodyT.has(q)) score += 1;
  }
  const qTags = inferTags(queryTokens.join(' '));
  for (const t of qTags) if (tagT.has(t)) score += 2;
  const qTerms = techTerms(queryTokens.join(' '));
  const dTerms = techTerms(decisionText(d));
  for (const t of qTerms) if (dTerms.includes(t)) score += 2;
  if (d.status === 'active') score *= 1.15;
  if (d.status === 'superseded' || d.status === 'reverted') score *= 0.6;
  return Math.round(score * 100) / 100;
}

const ADOPT_VERB = /\b(add|adds|adding|use|using|build|building|introduce|introducing|migrate|migrating|switch|switching|move|moving|implement|implementing|create|creating|adopt|adopting|replace|replacing|enable|enabling|support|supporting|store|storing|expose|exposing|log|logging|write|writing)\b/i;

/**
 * Deterministic drift signal: new work adopts an option that a past decision
 * explicitly rejected, or contradicts a "no X / only Y" rule.
 */
export function heuristicConflicts(work: WorkItem, decisions: Decision[]): Array<{ decisionId: string; reason: string; severity: Severity }> {
  const workText = `${work.title}\n${work.description}\n${(work.changedFiles || []).join(' ')}`;
  const workTerms = techTerms(workText);
  const workNorm = ` ${normalize(workText)} `;
  const adopting = ADOPT_VERB.test(workText);
  const out: Array<{ decisionId: string; reason: string; severity: Severity }> = [];
  for (const d of decisions) {
    if (d.status !== 'active') continue;
    const rejected = uniq((d.alternatives || []).flatMap((a) => techTerms(a).concat(normalize(a).split(' ').length <= 3 ? [canonicalTerm(a)] : [])))
      .filter((t) => t.length > 2);
    const hit = rejected.find((t) => workTerms.includes(t) || workNorm.includes(` ${t} `));
    if (hit) {
      const chosen = techTerms(`${d.title} ${d.summary}`).filter((t) => t !== hit);
      out.push({
        decisionId: d.id,
        reason: `This work brings in "${hit}", which the team rejected in "${d.title}"${chosen.length ? ` (chose ${chosen.join(', ')})` : ''}.`,
        severity: adopting ? 'high' : 'medium',
      });
      continue;
    }
    // "No custom passwords" style rules: forbidden phrase in decision, present in work.
    const forbid = `${d.title} ${d.summary}`.match(/\b(?:no|never|do not|don't|must not|not)\s+(?:use\s+|build\s+|store\s+)?(?:any\s+)?(custom\s+\w+|\w+)/i);
    if (forbid) {
      const term = normalize(forbid[1]);
      const words = term.split(' ').filter((w) => !STOPWORDS.has(w));
      if (words.length && words.every((w) => workNorm.includes(` ${w}`)) && adopting) {
        out.push({
          decisionId: d.id,
          reason: `This work does "${term}", which goes against "${d.title}".`,
          severity: 'high',
        });
      }
    }
  }
  return out;
}

export function severityRank(s: Severity): number {
  return s === 'high' ? 3 : s === 'medium' ? 2 : 1;
}
