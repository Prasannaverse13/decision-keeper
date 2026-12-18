// avi:jira:created:issue / avi:jira:updated:issue -> drift check
import { enqueue, logError, rememberTriggerContext } from './common';

interface IssueEvent {
  eventType?: string;
  atlassianId?: string;
  issue?: { id?: string; key?: string };
  changelog?: { items?: Array<{ field?: string; fieldId?: string }> };
}

const WATCHED = new Set(['summary', 'description', 'components', 'issuetype', 'labels']);

export async function onJiraIssue(event: IssueEvent, context: unknown): Promise<void> {
  try {
    await rememberTriggerContext(context);
    const key = event.issue?.key;
    if (!key) return;
    const items = event.changelog?.items || [];
    // On updates only re-check when the content changed (our own label edit must not loop).
    if (event.eventType?.includes('updated') && items.length && !items.some((i) => WATCHED.has(i.fieldId || i.field || '') && (i.fieldId || i.field) !== 'labels')) return;
    await enqueue([{ kind: 'jira-drift', issueKey: key, actor: event.atlassianId }], 3);
  } catch (e) {
    logError('onJiraIssue', e);
  }
}
