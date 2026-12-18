// Daily backfill: recent Confluence pages, Jira issues and open Bitbucket PRs.
import { getSettings } from '../core/config';
import { listOpenPRs } from '../core/sources/bitbucket';
import { recentPages } from '../core/sources/confluence';
import { searchIssues } from '../core/sources/jira';
import { enqueue, logError, type ScanJob } from './common';

/** Fan the scan out as queue jobs so each unit runs in its own invocation. */
export async function planScan(days: number): Promise<{ jobs: number; errors: string[] }> {
  const settings = await getSettings();
  const jobs: ScanJob[] = [];
  const errors: string[] = [];
  if (settings.sources.confluence) {
    try {
      (await recentPages(days, settings.spaces, 50)).forEach((p) => jobs.push({ kind: 'confluence-page', pageId: p.id }));
    } catch (e) {
      errors.push(`Confluence: ${(e as Error).message}`);
    }
  }
  if (settings.sources.jira) {
    try {
      const proj = settings.projects.length ? `project in (${settings.projects.map((p) => `"${p}"`).join(',')}) AND ` : '';
      const issues = await searchIssues(`${proj}updated >= -${Math.max(1, days)}d ORDER BY updated DESC`, 100);
      issues.forEach((i) => jobs.push({ kind: 'jira-comments', issueKey: i.key }));
      // Drift checks run after extraction jobs have had time to land.
      issues.forEach((i) => jobs.push({ kind: 'jira-drift', issueKey: i.key }));
    } catch (e) {
      errors.push(`Jira: ${(e as Error).message}`);
    }
  }
  if (settings.sources.bitbucket && settings.bitbucket.workspace) {
    for (const repo of settings.bitbucket.repos) {
      try {
        (await listOpenPRs(settings.bitbucket.workspace, repo, 20)).forEach((pr) => jobs.push({ kind: 'bitbucket-pr', repo, prId: pr.id }));
      } catch (e) {
        errors.push(`Bitbucket ${repo}: ${(e as Error).message}`);
      }
    }
  }
  const extract = jobs.filter((j) => j.kind !== 'jira-drift' && j.kind !== 'bitbucket-pr');
  const later = jobs.filter((j) => j.kind === 'jira-drift' || j.kind === 'bitbucket-pr');
  await enqueue(extract);
  await enqueue(later, 60);
  return { jobs: jobs.length, errors };
}

export async function scheduledScan(): Promise<void> {
  try {
    const r = await planScan(2);
    console.log(`[decision-keeper] scheduled scan queued ${r.jobs} job(s)${r.errors.length ? `; errors: ${r.errors.join(' | ')}` : ''}`);
  } catch (e) {
    logError('scheduledScan', e);
  }
}
