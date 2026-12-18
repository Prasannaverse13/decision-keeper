// Web trigger called by a Bitbucket webhook (pullrequest:created / updated /
// comment_created). Guarded by the shared secret shown in Settings.
import { getWebhookSecret } from '../core/config';
import { enqueue, logError } from './common';

interface WebTriggerRequest {
  body?: string;
  headers?: Record<string, string[]>;
  queryParameters?: Record<string, string[]>;
}

const reply = (statusCode: number, body: unknown) => ({ statusCode, headers: { 'Content-Type': ['application/json'] }, body: JSON.stringify(body) });

export async function onBitbucketPR(req: WebTriggerRequest) {
  try {
    const secret = req.queryParameters?.secret?.[0];
    if (!secret || secret !== (await getWebhookSecret())) return reply(401, { error: 'bad secret' });
    const event = req.headers?.['x-event-key']?.[0] || '';
    if (!event.startsWith('pullrequest:')) return reply(202, { ignored: event });
    const payload = JSON.parse(req.body || '{}') as { pullrequest?: { id?: number }; repository?: { name?: string; slug?: string; full_name?: string } };
    const prId = payload.pullrequest?.id;
    const repo = payload.repository?.slug || payload.repository?.name || payload.repository?.full_name?.split('/')[1];
    if (!prId || !repo) return reply(400, { error: 'missing pull request or repository' });
    await enqueue([{ kind: 'bitbucket-pr', repo, prId }], 2);
    return reply(202, { queued: `${repo}#${prId}`, event });
  } catch (e) {
    logError('onBitbucketPR', e);
    return reply(500, { error: 'internal error' });
  }
}
