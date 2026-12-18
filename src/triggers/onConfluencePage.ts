// avi:confluence:created:page / avi:confluence:updated:page -> extract decisions
import { enqueue, logError, rememberTriggerContext } from './common';

interface PageEvent {
  eventType?: string;
  content?: { id?: string; type?: string; title?: string; status?: string };
}

export async function onConfluencePage(event: PageEvent, context: unknown): Promise<void> {
  try {
    await rememberTriggerContext(context);
    const id = event.content?.id;
    if (!id || (event.content?.status && event.content.status !== 'current')) return;
    // Queue it: extraction may call the LLM and must not hold up the product event.
    await enqueue([{ kind: 'confluence-page', pageId: String(id) }], 5);
  } catch (e) {
    logError('onConfluencePage', e);
  }
}
