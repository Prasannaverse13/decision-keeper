import { Queue } from '@forge/events';
import { captureContext } from '../core/service';

export const scanQueue = new Queue({ key: 'dk-scan-queue' });

export type ScanJob =
  | { kind: 'confluence-page'; pageId: string; force?: boolean }
  | { kind: 'jira-comments'; issueKey: string }
  | { kind: 'jira-drift'; issueKey: string; actor?: string }
  | { kind: 'bitbucket-pr'; repo: string; prId: number }
  | { kind: 'full-scan'; days: number };

/** Pull cloudId out of a trigger context (installContext is "ari:cloud:jira::site/<cloudId>"). */
export async function rememberTriggerContext(context: unknown): Promise<void> {
  const c = (context || {}) as { cloudId?: string; installContext?: string };
  const fromAri = c.installContext?.match(/site\/([0-9a-f-]{36})/)?.[1];
  await captureContext({ cloudId: c.cloudId || fromAri });
}

export async function enqueue(jobs: ScanJob[], delayInSeconds?: number): Promise<void> {
  for (let i = 0; i < jobs.length; i += 50) {
    await scanQueue.push(jobs.slice(i, i + 50).map((body) => ({ body: body as unknown as Record<string, unknown>, delayInSeconds })));
  }
}

export function logError(where: string, e: unknown): void {
  console.error(`[decision-keeper] ${where} failed: ${(e as Error)?.message || String(e)}`);
}
