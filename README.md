# Decision Keeper

**Remembers why your team made each choice, links every decision into the Teamwork Graph, and warns you when new work goes against an old decision.**

Atlassian Codegeist 2026 · Apps for Software Teams · Forge app + Rovo agent + assignable agent + MCP server + Teamwork Graph connector.

Teams decide things in Confluence pages, Jira comments and Bitbucket pull requests. Six months later nobody remembers why, new people undo old choices, and the same debate happens again. Decision Keeper finds those decisions automatically, keeps each one as a clean record (what, why, who, when, status, source link), and checks every new work item and pull request against them.

---

## What it does

| | |
| --- | --- |
| **Finds decisions** | Confluence page created/updated, Jira comment created, Bitbucket PR created/updated, plus a daily backfill. A keyword filter runs first; Forge LLM extracts strict JSON; a heuristic extractor is the fallback. |
| **Keeps clean records** | Title, summary, rationale, rejected options, tags, status, who decided, when, exact source quote and link, linked work, supersede chain. Duplicates merge; a decision that reverses an older one supersedes it automatically. |
| **Links into the Teamwork Graph** | Each decision is written as an `atlassian:document` through a `graph:connector`, with owners (people who decided) and `issueIdOrKeys` associations (Teamwork Graph links each to the Jira work items). Curated graph queries read related work and people back. |
| **Catches drift** | New/updated Jira work and Bitbucket PRs are checked against past decisions (keyword + tag candidates, Teamwork Graph context, LLM judgement plus a deterministic "adopts a rejected option" rule). Medium/high conflicts become a drift alert and one comment with the decision, quote and link, never twice. |
| **Answers "why"** | Rovo agent, the Decision Log "Ask why" bar, and MCP clients all call the same `askWhy`. |
| **Reviews assigned work** | Assign a Jira work item to **Decision Keeper Reviewer** (`rovo:agentConnector`, A2A 1.0). It reads the ticket, checks drift, posts one comment (related decisions, conflicts, next step), adds label `decision-checked`, and hands the ticket back to the reporter when there is a conflict. |
| **MCP server** | `rovo:mcp` exposes `ask_why`, `list_decisions`, `get_decision`, `check_drift`, `record_decision`, `mark_superseded` to Rovo Studio agents and to Claude, Cursor or any MCP client at `https://mcp.atlassian.com/forge/<appId>`. |

### Screens (UI Kit)
- **Jira issue panel:** drift alerts at the top (Acknowledge / Dismiss), related decisions with source quotes, Run drift check, Record.
- **Confluence byline:** "N decisions on this page" popup, Scan page, Record.
- **Decision Log (Jira global page):** stats row, Ask why, search + tag/status/source/date filters, table, detail view (rationale, rejected options, people, linked work, history/supersede chain, drift alerts, Teamwork Graph links, status actions), Drift alerts tab, Insights charts.
- **Settings (Jira admin page):** sources, spaces/projects, confidence threshold, comment policy, LLM model, Bitbucket token + webhook, agent bridge, full scan, graph resync.

Design research and decision ledger: [docs/DESIGN.md](docs/DESIGN.md).

---

## Architecture

![Decision Keeper architecture](docs/images/architecture.png)

<sub>Source: [docs/images/architecture.svg](docs/images/architecture.svg). Text version below.</sub>

```
Confluence pages ─┐  avi:confluence:created/updated:page
Jira comments ────┼─ avi:jira:commented:issue ──> queue ─> Extractor (filter -> Forge LLM -> rules) ─> Decision Store (KVS entities)
Bitbucket PRs ────┘  Bitbucket webhook -> web trigger                                      │
                                                                                          ├─> Teamwork Graph (graph:connector write, curated query read)
New / updated issue ─ avi:jira:created/updated:issue ─> Drift checker ─> DriftAlert + one comment + issue panel
Rovo agent ──────> actions ask_why, list_decisions, get_decision, check_drift, record_decision, mark_superseded
Rovo skills ─────> same actions (decision-drift-review, decision-archaeology)
MCP server ──────> same actions (rovo:mcp)
Assignable agent ─> Jira A2A ─> remote/ (FIT verified) ─> agent-bridge web trigger ─> reviewAssignedIssue
UI Kit ──────────> resolvers
                      every path ──> src/core/service.ts (one shared service layer)
```

```
src/
  index.ts                 every Forge handler
  core/                    the ONLY business logic
    types.ts  config.ts  store.ts  text.ts  rules.ts  llm.ts
    extractor.ts  drift.ts  graph.ts  format.ts  service.ts
    sources/ confluence.ts  jira.ts  bitbucket.ts
  triggers/                onConfluencePage, onJiraIssue, onJiraComment, onBitbucketPR, scheduledScan, scanConsumer
  rovo/actions.ts          action handlers (agent + skills + MCP)
  mcp/server.ts            MCP tool contract (tests keep it in sync with the manifest)
  agentConnector/assigned.ts  bridge web trigger for the assignable agent
  graphConnector/connector.ts graph:connector lifecycle
  resolvers/index.ts       UI resolvers
  frontend/                issuePanel, confluenceByline, decisionLog, settings (+ components)
skills/                    rovo:skill SKILL.md files
remote/                    A2A 1.0 JSON-RPC service for rovo:agentConnector (Vercel or any Node host)
seed/seed.ts               demo data
test/                      unit + manifest sync + demo story tests
```

### Forge modules used
`rovo:agent`, `action` (x6), `rovo:skill` (x2), `rovo:mcp`, `rovo:agentConnector` + `endpoint` + `remotes`, `llm`, `graph:connector`, `trigger` (x3), `scheduledTrigger`, `consumer` (async events queue), `webtrigger` (x2), `jira:issuePanel`, `jira:globalPage`, `jira:adminPage`, `confluence:contentBylineItem`, custom entities `decision` and `drift-alert` (KVS). App compatibility: Jira required, Confluence optional.

### Notes from the Dec 2026 docs
- Multi-app compatibility supports **Jira + Confluence only**, so Bitbucket is reached through its REST API with a workspace access token (stored with `kvs.setSecret`) and a webhook into a Forge web trigger.
- `rovo:agentConnector` requires a remote **A2A 1.0** server; Jira sends `SendMessage` with the work item in a `data` part. `remote/` implements it, verifies the Forge Invocation Token against Forge JWKS, and calls the `agent-bridge` web trigger so logic stays in `src/core`.
- Teamwork Graph reads use **curated queries** (`jiraWorkItemHierarchy`, `jiraWorkItemLinkedExternalPullRequests`, `confluencePageOwners`, `confluencePageContributors`, `atlassianUserWorkItems`); raw Cypher is unavailable to new apps.
- `app.rovo` metadata (tag `dk`, description, keywords) is set, as required for `rovo:skill` / `rovo:mcp` apps from Jan 5 2027. The local `@forge/manifest` 13.11.0 schema still rejects it, but the Forge service (`forge lint` / `forge deploy`) accepts it.
- Forge apps cannot call Jira's bulk `/permissions/check`, so the agent's Browse check uses `/user/permission/search?permissions=BROWSE_PROJECTS` for the invoking account.

---

## Setup

Prerequisites: Node 22+ (tested on Node 26), Forge CLI 16.2+, an Atlassian developer site with Jira, Confluence and Rovo.

```powershell
npm install -g @forge/cli
forge login                       # Atlassian email + API token from id.atlassian.com/manage/api-tokens
forge site provision              # free Codegeist dev site (Jira, Confluence, Rovo, 90 days)

cd D:\Codegeist\decision-keeper
npm install
forge register                    # writes your app id into manifest.yml
```

### 1. Deploy the assignable-agent remote (once)
The agent connector needs a public HTTPS endpoint. The service in `remote/` is framework-free and deploys to Vercel as-is:

```powershell
cd remote
npm install
npx vercel deploy --prod          # note the URL, e.g. https://decision-keeper-agent.vercel.app
cd ..
```
Any Node 22.6+ host works too: `node --experimental-strip-types server.ts` (PORT defaults to 8787).

### 2. Deploy and install the Forge app
```powershell
$env:DK_AGENT_URL = "https://decision-keeper-agent.vercel.app"   # the remote's base URL
forge lint
forge deploy -e development
forge install --site <your-site>.atlassian.net --product jira
forge install --site <your-site>.atlassian.net --product confluence   # connects the optional Confluence app
```
(`forge install --demo-site` also works on the provisioned Codegeist site.)

### 3. Finish wiring (admin, 5 minutes)
1. **Shared secret + remote env vars.** Generate one secret and set it on both sides (never paste it in chat):
   `forge variables set --encrypt DK_WEBHOOK_SECRET <secret> -e <env>` then `forge deploy`;
   `forge webtrigger create -f agent-bridge -s <site> -p Jira -e <env>` gives `DK_BRIDGE_URL`;
   on Vercel set `DK_APP_ID` (manifest UUID), `DK_BRIDGE_URL`, `DK_BRIDGE_SECRET` (= the secret) and `npx vercel deploy --prod`.
   The settings page also shows the bridge URL and secret. One remote serves one installation (the demo site); multi-tenant routing by cloud id is a next step.
2. **Teamwork Graph.** admin.atlassian.com > Apps > Sites > your site > Connected apps > Decision Keeper > Connections > **Connect** (Teamwork Graph connector). Existing decisions sync immediately.
3. **Bitbucket (optional).** Create a workspace access token (scopes: Repositories read, Pull requests read/write). In Settings, enter workspace, repos, and token. Add the shown webhook URL to the repo (Pull request: created, updated, comment created).
4. **MCP for external clients (optional).** admin.atlassian.com > Apps > Sites > Connected apps > Decision Keeper > enable the MCP tools.

### 4. Seed demo data and scan
```powershell
$env:ATLASSIAN_SITE = "https://<your-site>.atlassian.net"
$env:ATLASSIAN_EMAIL = "<you>"
$env:ATLASSIAN_API_TOKEN = "<api token>"
# optional: $env:BITBUCKET_WORKSPACE, $env:BITBUCKET_REPO (default web-api), $env:BITBUCKET_API_TOKEN
node seed/seed.ts
```
Then Settings > **Run full scan** (30 days). Within a few minutes the Decision Log fills from Confluence (4 ADRs), Jira (a decision in a comment) and Bitbucket. Drift alerts appear on `DK-1` and `DK-2` and on the GraphQL PR.

### Production + share link
```powershell
forge deploy -e production
forge install --site <site> --product jira -e production
```
Developer console > your app > Distribution > **Share** to get the install link for judges (see [docs/MARKETPLACE.md](docs/MARKETPLACE.md)).

---

## Judge test steps
Use the install link from the Devpost page (or the demo site credentials provided there).

1. **Decision Log:** Jira > Apps > **Decision Log**. You see stats, the table of decisions found automatically, and their sources. Open *Use PostgreSQL instead of MongoDB* to see why, rejected options, people, history, and its Teamwork Graph status.
2. **Drift alert:** open **DK-1 "Add MongoDB cache for sessions"**. The *Decision Keeper* panel shows a High drift alert linking ADR-001 and quoting it, and the issue has one Decision Keeper comment. Click *Acknowledge*.
3. **Live check:** create a new work item "Store audit events in MongoDB". Within seconds the comment and alert appear (or press *Run drift check*).
4. **Assignable agent:** assign **DK-2 "Build custom password login"** to *Decision Keeper Reviewer*. It comments with related decisions and the conflict with ADR-002, adds `decision-checked`, and hands the ticket back to the reporter.
5. **Rovo agent:** open Rovo chat > *Decision Keeper* > "Why did we pick Postgres?". The answer cites the ADR link. Try "Record a decision: use Kafka for order events instead of polling" and check that it appears in the log.
6. **Supersede:** in the agent: "Record a decision: move session storage to MongoDB instead of Postgres". The Postgres decision becomes *Superseded* (strike-through) and the history shows the chain.
7. **Confluence:** open ENG > *ADR-003: API style*. Click **Decisions** in the byline to see the decision recorded from that page.
8. **Bitbucket:** open the *Add GraphQL endpoint for orders* PR. Decision Keeper commented that it goes against ADR-003.
9. **MCP:** in Claude Code, run `claude mcp add --transport http decision-keeper https://mcp.atlassian.com/forge/<appId>`, sign in, then ask "use ask_why: why do we use REST?".

---

## Development
```powershell
npm run typecheck     # tsc, strict, includes UI Kit prop types
npm test              # 24 core/manifest/demo tests + 7 A2A remote tests
forge lint
forge tunnel          # live logs while clicking around
forge logs -e development
```

## Security and privacy
- Data stays in Forge storage (KVS custom entities) on Atlassian infrastructure. LLM calls use Atlassian-hosted Forge LLMs.
- Egress: `api.bitbucket.org` (only when an admin adds a token) and the agent remote, which receives the work item key and invoking user id and returns markdown. It stores nothing beyond in-memory task status.
- The remote verifies every Forge Invocation Token (JWKS, issuer, audience). Web triggers require a 48-hex-char secret from Forge secret storage, rotatable in Settings.
- The assignable agent checks the invoking user's Browse permission on the work item before acting.
- Admin resolvers only run from the admin page module.
- Known limitation: decisions are visible to all app users in the log, including ones extracted from restricted pages. Restrict scanned spaces in Settings for sensitive content.

## License
MIT
