// Vercel serverless entry: POST /api/a2a  (also serves GET /api/a2a health)
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleHttp, type Env } from '../src/a2a.ts';

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString('utf8');
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const [status, body] = await handleHttp(
    req.method || 'GET',
    (req.url || '').split('?')[0],
    { authorization: req.headers.authorization, 'x-card': /[?&]card=1/.test(req.url || '') ? '1' : undefined },
    req.method === 'POST' ? await readBody(req) : '',
    process.env as unknown as Env,
  );
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}
