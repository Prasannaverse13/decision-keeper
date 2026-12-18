// Comment and answer formatting. Every decision we mention carries its source link.
import type { Decision, DriftResult } from './types';
import { truncate } from './text';

type AdfInline = { type: 'text'; text: string; marks?: Array<{ type: string; attrs?: Record<string, string> }> };
type AdfBlock = Record<string, unknown>;

const t = (text: string, marks?: AdfInline['marks']): AdfInline => (marks ? { type: 'text', text, marks } : { type: 'text', text });
const strong = (text: string) => t(text, [{ type: 'strong' }]);
const link = (text: string, href: string) => (href ? t(text, [{ type: 'link', attrs: { href } }]) : t(text));
const em = (text: string) => t(text, [{ type: 'em' }]);
const p = (...content: AdfInline[]): AdfBlock => ({ type: 'paragraph', content });
const bullets = (items: AdfInline[][]): AdfBlock => ({ type: 'bulletList', content: items.map((c) => ({ type: 'listItem', content: [p(...c)] })) });
const panel = (panelType: 'warning' | 'info' | 'success' | 'note', content: AdfBlock[]): AdfBlock => ({ type: 'panel', attrs: { panelType }, content });

const SEV_LABEL = { high: 'High', medium: 'Medium', low: 'Low' } as const;

export function driftCommentAdf(result: DriftResult, decisionLogUrl?: string): AdfBlock {
  const items = result.conflicts.map((c) => [
    strong(`${SEV_LABEL[c.severity]}: `),
    link(c.decisionTitle, c.decisionUrl),
    t(` — ${c.reason}`),
    ...(c.excerpt ? [t(' Source says: '), em(`"${truncate(c.excerpt, 220)}"`)] : []),
  ]);
  const content: AdfBlock[] = [
    p(strong('Decision Keeper: this work may go against a past team decision.')),
    bullets(items),
    p(t('If the decision changed, record the new one so the log stays true. Otherwise, consider adjusting this work.')),
  ];
  if (decisionLogUrl) content.push(p(link('Open the Decision Log', decisionLogUrl)));
  return { type: 'doc', version: 1, content: [panel('warning', content)] };
}

export function driftCommentMarkdown(result: DriftResult): string {
  const lines = result.conflicts.map(
    (c) => `- **${SEV_LABEL[c.severity]}**: [${c.decisionTitle}](${c.decisionUrl}) — ${c.reason}${c.excerpt ? `\n  > ${truncate(c.excerpt, 220)}` : ''}`,
  );
  return [
    '**Decision Keeper: this pull request may go against a past team decision.**',
    '',
    ...lines,
    '',
    '_If the decision changed, record the new one in the Decision Log. Otherwise, consider adjusting this change._',
  ].join('\n');
}

export interface ReviewOutcome {
  issueKey: string;
  result: DriftResult;
  related: Decision[];
  handedBackTo?: string;
  labelAdded: boolean;
  nextStep: string;
}

export function reviewCommentAdf(o: ReviewOutcome): AdfBlock {
  const content: AdfBlock[] = [p(strong('Decision Keeper review'), t(` for ${o.issueKey}`))];
  if (o.result.conflicts.length) {
    content.push(
      panel(
        'warning',
        [
          p(strong(`${o.result.conflicts.length} possible conflict${o.result.conflicts.length > 1 ? 's' : ''} with past decisions`)),
          bullets(o.result.conflicts.map((c) => [strong(`${SEV_LABEL[c.severity]}: `), link(c.decisionTitle, c.decisionUrl), t(` — ${c.reason}`)])),
        ],
      ),
    );
  } else {
    content.push(panel('success', [p(t('No conflicts with recorded decisions.'))]));
  }
  if (o.related.length) {
    content.push(p(strong('Related decisions')));
    content.push(bullets(o.related.slice(0, 5).map((d) => [link(d.title, d.source.url), t(` (${d.status}, from ${d.source.product})`)])));
  } else {
    content.push(p(em('No related decisions found in the log.')));
  }
  content.push(p(strong('Suggested next step: '), t(o.nextStep)));
  return { type: 'doc', version: 1, content };
}

export function reviewMarkdown(o: ReviewOutcome): string {
  const out: string[] = [`## Decision Keeper review: ${o.issueKey}`, ''];
  if (o.result.conflicts.length) {
    out.push(`**${o.result.conflicts.length} possible conflict(s) with past decisions**`, '');
    o.result.conflicts.forEach((c) => out.push(`- **${SEV_LABEL[c.severity]}**: [${c.decisionTitle}](${c.decisionUrl}) — ${c.reason}`));
  } else {
    out.push('No conflicts with recorded decisions.');
  }
  out.push('');
  if (o.related.length) {
    out.push('**Related decisions**', '');
    o.related.slice(0, 5).forEach((d) => out.push(`- [${d.title}](${d.source.url}) (${d.status}, from ${d.source.product})`));
    out.push('');
  }
  out.push(`**Next step:** ${o.nextStep}`);
  const done = ['Posted this review as a comment', o.labelAdded ? 'added label `decision-checked`' : '', o.handedBackTo ? 'assigned the work item back to the reporter' : '']
    .filter(Boolean)
    .join(', ');
  out.push('', `<details>\n<summary>What I did</summary>\n\n${done}. Checked ${o.result.candidates.length} candidate decision(s)${o.result.graphContext.available ? ` and ${o.result.graphContext.relatedWork.length} related item(s) from the Teamwork Graph` : ''}.\n\n</details>`);
  return out.join('\n');
}

export function answerMarkdown(question: string, hits: Array<{ decision: Decision; score: number }>, narrative?: string): string {
  if (!hits.length) return `I could not find a recorded decision about "${question}". If the team decided this, record it with recordDecision so it is not lost.`;
  const lines = hits.map(({ decision: d }) => {
    const why = d.rationale ? ` Why: ${d.rationale}` : '';
    const alt = d.alternatives.length ? ` Rejected: ${d.alternatives.join(', ')}.` : '';
    return `- **${d.title}** (${d.status}, ${d.decidedAt.slice(0, 10)}).${why}${alt} Source: ${d.source.url}`;
  });
  return [narrative || `Here is what the team decided:`, '', ...lines].join('\n');
}
