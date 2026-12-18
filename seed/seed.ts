// Seed the demo site with real content for Decision Keeper to discover.
// Idempotent: re-running skips anything that already exists.
//
//   $env:ATLASSIAN_SITE="https://your-site.atlassian.net"
//   $env:ATLASSIAN_EMAIL="you@example.com"
//   $env:ATLASSIAN_API_TOKEN="<token from id.atlassian.com/manage/api-tokens>"
//   # optional Bitbucket part:
//   $env:BITBUCKET_WORKSPACE="your-workspace"; $env:BITBUCKET_REPO="web-api"
//   $env:BITBUCKET_EMAIL="you@example.com"; $env:BITBUCKET_API_TOKEN="<Bitbucket API token>"
//   (or $env:BITBUCKET_ACCESS_TOKEN="<repository access token>")
//   node seed/seed.ts
//
// Creates:
//  - Confluence space ENG with 4 ADR pages (+1 page with no decisions)
//  - Jira project DK with 6 work items, 2 of which conflict with the ADRs,
//    and one comment that records a decision in Jira
//  - Bitbucket repo with one PR that adds a GraphQL endpoint (conflicts with ADR-003)

const SITE = (process.env.ATLASSIAN_SITE || '').replace(/\/$/, '');
const EMAIL = process.env.ATLASSIAN_EMAIL || '';
const TOKEN = process.env.ATLASSIAN_API_TOKEN || '';
const SPACE_KEY = process.env.SEED_SPACE_KEY || 'ENG';
const PROJECT_KEY = process.env.SEED_PROJECT_KEY || 'DK';

if (!SITE || !EMAIL || !TOKEN) {
  console.error('Set ATLASSIAN_SITE, ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN first (see the header of seed/seed.ts).');
  process.exit(1);
}

const auth = 'Basic ' + Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64');

async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}, okStatuses: number[] = []): Promise<{ status: number; data: T }> {
  const res = await fetch(`${SITE}${path}`, {
    method: init.method || 'GET',
    headers: { Authorization: auth, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    /* keep text */
  }
  if (!res.ok && !okStatuses.includes(res.status)) throw new Error(`${init.method || 'GET'} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
  return { status: res.status, data };
}

const log = (s: string) => console.log(`  ${s}`);

// ---------------------------------------------------------------- content
const ADRS: Array<{ title: string; body: string }> = [
  {
    title: 'ADR-001: Database choice',
    body: `<p><strong>Status:</strong> Accepted</p>
<h2>Context</h2><p>Orders, payments and refunds must stay consistent. We compared PostgreSQL and MongoDB during the platform rewrite.</p>
<h2>Decision</h2><p>We decided to use PostgreSQL instead of MongoDB because we need relational integrity and multi-table transactions across orders and payments.</p>
<p>Session and cache data will also live in Postgres or Redis, not in a document store.</p>
<h2>Consequences</h2><p>We run one managed Postgres cluster. Teams must not add new MongoDB collections.</p>
<p>Open question: should we revisit read replicas next quarter?</p>`,
  },
  {
    title: 'ADR-002: Authentication approach',
    body: `<p><strong>Status:</strong> Accepted</p>
<h2>Context</h2><p>Storing passwords means owning resets, breaches and MFA.</p>
<h2>Decision</h2><p>We will use Atlassian OAuth (OpenID Connect) for sign in, no custom passwords, because we do not want to store or rotate user credentials ourselves.</p>
<h2>Consequences</h2><p>Every new app uses the shared OAuth client. Building a username and password form is not allowed.</p>`,
  },
  {
    title: 'ADR-003: API style',
    body: `<p><strong>Status:</strong> Accepted</p>
<h2>Context</h2><p>Partners integrate with our public API and rely on HTTP caching and simple tooling.</p>
<h2>Decision</h2><p>We chose REST instead of GraphQL for all public APIs because our partners need cacheable endpoints and our gateway, rate limiting and docs tooling are built for REST.</p>
<h2>Consequences</h2><p>New endpoints follow the REST style guide. No GraphQL endpoints in public services.</p>`,
  },
  {
    title: 'ADR-004: Logging standard',
    body: `<p><strong>Status:</strong> Accepted</p>
<h2>Decision</h2><p>We agreed that all services log structured JSON only, instead of plain text logs, because our alerting and search depend on parsing fields like trace_id and user_id.</p>
<h2>Consequences</h2><p>console.log and printf style logging are not allowed in production code. Use the shared logger.</p>`,
  },
  {
    title: 'Sprint 14 retro notes',
    body: `<p>What went well: faster deploys. What could improve: flaky tests in checkout.</p><p>Should we try pairing on Fridays? Maybe we could look at a new test runner later.</p>`,
  },
];

const ISSUES: Array<{ summary: string; description: string; note: string }> = [
  { summary: 'Add MongoDB cache for sessions', description: 'Store user sessions in a new MongoDB collection so the session service scales horizontally.', note: 'conflicts with ADR-001' },
  { summary: 'Build custom password login', description: 'Add an email and password sign-in form with bcrypt hashing and a forgot-password flow.', note: 'conflicts with ADR-002' },
  { summary: 'Add pagination to the orders REST endpoint', description: 'GET /v1/orders should support cursor pagination with a limit parameter.', note: 'aligned with ADR-003' },
  { summary: 'Ship JSON log formatter for payments service', description: 'Replace the remaining printf logs in payments with the shared structured JSON logger.', note: 'aligned with ADR-004' },
  { summary: 'Set up Postgres read replica for reporting', description: 'Reporting queries slow down checkout. Add a read replica and point the reporting service at it.', note: 'aligned with ADR-001; carries a decision comment' },
  { summary: 'Add dark mode toggle to the web app', description: 'Respect the OS theme and add a toggle in profile settings.', note: 'unrelated' },
];

const DECISION_COMMENT =
  'Agreed in standup: we will use Redis for rate limiting instead of in-memory counters, because we run multiple pods and counters must be shared.';

// ---------------------------------------------------------------- Confluence
async function seedConfluence(): Promise<void> {
  console.log(`Confluence space ${SPACE_KEY}`);
  let spaceId: string | undefined;
  const found = await api(`/wiki/api/v2/spaces?keys=${SPACE_KEY}`);
  spaceId = found.data.results?.[0]?.id;
  if (!spaceId) {
    const created = await api('/wiki/api/v2/spaces', { method: 'POST', body: { key: SPACE_KEY, name: 'Engineering' } }, [400, 404, 405]);
    spaceId = created.data?.id;
    if (!spaceId) {
      const v1 = await api('/wiki/rest/api/space', { method: 'POST', body: { key: SPACE_KEY, name: 'Engineering', description: { plain: { value: 'Engineering decisions and notes', representation: 'plain' } } } });
      const again = await api(`/wiki/api/v2/spaces?keys=${SPACE_KEY}`);
      spaceId = again.data.results?.[0]?.id || v1.data?.id;
    }
    log(`created space ${SPACE_KEY}`);
  } else log(`space ${SPACE_KEY} exists`);

  for (const page of ADRS) {
    const existing = await api(`/wiki/api/v2/pages?space-id=${spaceId}&title=${encodeURIComponent(page.title)}`);
    if (existing.data.results?.length) {
      log(`page exists: ${page.title}`);
      continue;
    }
    await api('/wiki/api/v2/pages', { method: 'POST', body: { spaceId, status: 'current', title: page.title, body: { representation: 'storage', value: page.body } } });
    log(`created page: ${page.title}`);
  }
}

// ---------------------------------------------------------------- Jira
async function seedJira(): Promise<string[]> {
  console.log(`Jira project ${PROJECT_KEY}`);
  const me = (await api('/rest/api/3/myself')).data;
  const project = await api(`/rest/api/3/project/${PROJECT_KEY}`, {}, [404]);
  if (project.status === 404) {
    const templates = [
      ['software', 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic'],
      ['software', 'com.pyxis.greenhopper.jira:gh-simplified-scrum-classic'],
      ['business', 'com.atlassian.jira-core-project-templates:jira-core-simplified-task-tracking'],
    ];
    let created = false;
    for (const [type, template] of templates) {
      const r = await api('/rest/api/3/project', { method: 'POST', body: { key: PROJECT_KEY, name: 'Decision Keeper Demo', projectTypeKey: type, projectTemplateKey: template, leadAccountId: me.accountId, assigneeType: 'UNASSIGNED' } }, [400]);
      if (r.status < 300) {
        created = true;
        break;
      }
    }
    if (!created) throw new Error(`Could not create Jira project ${PROJECT_KEY}. Create it by hand (any template) and re-run.`);
    log(`created project ${PROJECT_KEY}`);
  } else log(`project ${PROJECT_KEY} exists`);

  const types = (await api(`/rest/api/3/issue/createmeta/${PROJECT_KEY}/issuetypes`)).data;
  const list: Array<{ id: string; name: string; subtask?: boolean }> = types.issueTypes || types.values || [];
  const issueType = list.find((t) => t.name === 'Task') || list.find((t) => !t.subtask);
  if (!issueType) throw new Error('No usable issue type in the project');

  const keys: string[] = [];
  for (const issue of ISSUES) {
    const jql = `project = ${PROJECT_KEY} AND summary ~ "\\"${issue.summary.replace(/"/g, '')}\\""`;
    const found = (await api('/rest/api/3/search/jql', { method: 'POST', body: { jql, maxResults: 1, fields: ['summary'] } })).data.issues || [];
    if (found.length) {
      keys.push(found[0].key);
      log(`work item exists: ${found[0].key} ${issue.summary}`);
      continue;
    }
    const created = await api('/rest/api/3/issue', {
      method: 'POST',
      body: {
        fields: {
          project: { key: PROJECT_KEY },
          issuetype: { id: issueType.id },
          summary: issue.summary,
          description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: issue.description }] }] },
        },
      },
    });
    keys.push(created.data.key);
    log(`created ${created.data.key}: ${issue.summary} (${issue.note})`);
  }

  const replicaKey = keys[4];
  const comments = (await api(`/rest/api/3/issue/${replicaKey}/comment`)).data.comments || [];
  const has = comments.some((c: any) => JSON.stringify(c.body).includes('Redis for rate limiting'));
  if (!has) {
    await api(`/rest/api/3/issue/${replicaKey}/comment`, { method: 'POST', body: { body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: DECISION_COMMENT }] }] } } });
    log(`added decision comment on ${replicaKey}`);
  } else log(`decision comment exists on ${replicaKey}`);
  return keys;
}

// ---------------------------------------------------------------- Bitbucket
async function seedBitbucket(): Promise<void> {
  const ws = process.env.BITBUCKET_WORKSPACE;
  const repo = process.env.BITBUCKET_REPO || 'web-api';
  const user = process.env.BITBUCKET_EMAIL || EMAIL;
  const token = process.env.BITBUCKET_API_TOKEN || process.env.BITBUCKET_ACCESS_TOKEN;
  if (!ws || !token) {
    console.log('Bitbucket: skipped (set BITBUCKET_WORKSPACE and BITBUCKET_API_TOKEN to seed the GraphQL pull request)');
    return;
  }
  console.log(`Bitbucket ${ws}/${repo}`);
  // Repository/workspace access tokens use Bearer; personal API tokens use Basic email:token.
  const bbAuth = process.env.BITBUCKET_ACCESS_TOKEN ? `Bearer ${process.env.BITBUCKET_ACCESS_TOKEN}` : 'Basic ' + Buffer.from(`${user}:${token}`).toString('base64');
  const bb = async (path: string, init: { method?: string; json?: unknown; form?: FormData } = {}, ok: number[] = []) => {
    const res = await fetch(`https://api.bitbucket.org/2.0${path}`, {
      method: init.method || 'GET',
      headers: { Authorization: bbAuth, Accept: 'application/json', ...(init.json ? { 'Content-Type': 'application/json' } : {}) },
      body: init.json ? JSON.stringify(init.json) : init.form,
    });
    const text = await res.text();
    if (!res.ok && !ok.includes(res.status)) throw new Error(`Bitbucket ${init.method || 'GET'} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
    return { status: res.status, data: text ? JSON.parse(text) : {} };
  };

  const exists = await bb(`/repositories/${ws}/${repo}`, {}, [404]);
  if (exists.status === 404) {
    await bb(`/repositories/${ws}/${repo}`, { method: 'POST', json: { scm: 'git', is_private: true, description: 'Decision Keeper demo service' } });
    log(`created repo ${repo}`);
    const f = new FormData();
    f.append('message', 'Initial commit');
    f.append('branch', 'main');
    f.append('README.md', '# web-api\n\nOrders service. Public API is REST (see ADR-003).\n');
    f.append('src/routes/orders.ts', "export const routes = { list: 'GET /v1/orders', get: 'GET /v1/orders/:id' };\n");
    await bb(`/repositories/${ws}/${repo}/src`, { method: 'POST', form: f });
    log('pushed initial commit to main');
  } else log(`repo ${repo} exists`);

  const title = 'Add GraphQL endpoint for orders';
  const open = await bb(`/repositories/${ws}/${repo}/pullrequests?state=OPEN&pagelen=50`);
  if ((open.data.values || []).some((p: any) => p.title === title)) {
    log('GraphQL pull request already open');
    return;
  }
  const f = new FormData();
  f.append('message', 'DK-3 Add GraphQL endpoint for orders');
  f.append('branch', 'feature/orders-graphql');
  f.append('src/graphql/schema.graphql', 'type Order { id: ID!, total: Float!, status: String! }\ntype Query { orders(first: Int): [Order!]! }\n');
  f.append('src/graphql/server.ts', "// Mounts Apollo Server at /graphql for partner integrations\nexport const path = '/graphql';\n");
  await bb(`/repositories/${ws}/${repo}/src`, { method: 'POST', form: f });
  const pr = await bb(`/repositories/${ws}/${repo}/pullrequests`, {
    method: 'POST',
    json: {
      title,
      description: 'Adds a public /graphql endpoint (Apollo Server) so partners can query orders with GraphQL instead of calling several REST endpoints.',
      source: { branch: { name: 'feature/orders-graphql' } },
      destination: { branch: { name: 'main' } },
    },
  });
  log(`opened PR #${pr.data.id}: ${title} (conflicts with ADR-003)`);
}

// ---------------------------------------------------------------- run
(async () => {
  console.log(`Seeding ${SITE}\n`);
  await seedConfluence();
  const keys = await seedJira();
  await seedBitbucket();
  console.log(`
Done. Next:
  1. Jira > Apps > Manage apps > Decision Keeper (settings) > Run full scan (look back 30 days).
     Page and comment triggers also pick up new content on their own.
  2. Open ${SITE}/browse/${keys[0]} : the Decision Keeper panel shows a drift alert for ADR-001.
  3. Open the Decision Log from Jira > Apps > Decision Log.`);
})().catch((e) => {
  console.error(`\nSeed failed: ${(e as Error).message}`);
  process.exit(1);
});
