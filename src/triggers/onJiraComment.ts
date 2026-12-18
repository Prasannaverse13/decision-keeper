// avi:jira:commented:issue -> extract decisions from the new comment
import { scanJiraComment } from '../core/service';
import { logError, rememberTriggerContext } from './common';

interface CommentEvent {
  issue?: { key?: string };
  comment?: { id?: string; author?: { accountType?: string } };
}

export async function onJiraComment(event: CommentEvent, context: unknown): Promise<void> {
  try {
    await rememberTriggerContext(context);
    const key = event.issue?.key;
    const id = event.comment?.id;
    if (!key || !id || event.comment?.author?.accountType === 'app') return;
    const r = await scanJiraComment(key, String(id));
    if (r.saved.length) console.log(`[decision-keeper] ${key} comment ${id}: saved ${r.saved.length} decision(s)`);
  } catch (e) {
    logError('onJiraComment', e);
  }
}
