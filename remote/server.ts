// Local / container entry: node --experimental-strip-types server.ts
import { createServer } from 'node:http';
import handler from './api/a2a.ts';

const port = Number(process.env.PORT || 8787);
createServer((req, res) => {
  handler(req, res).catch((e) => {
    console.error(e);
    res.statusCode = 500;
    res.end('{"error":"internal"}');
  });
}).listen(port, () => console.log(`Decision Keeper A2A remote on http://localhost:${port}/api/a2a`));
