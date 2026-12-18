# Devpost submission: Decision Keeper

**Tagline:** Remembers why your team made each choice, and warns you when new work goes against it.

**Category:** Apps for Software Teams
**Bonus prizes:** Best Agents (Rovo / Assignable) · Best app with Atlassian MCP · Best Teamwork Graph integration · Best Marketplace published app

**Links**
- Video (public YouTube, under 5 min): `<YOUTUBE_URL>`
- Install link: `<FORGE_SHARE_LINK>`
- Marketplace listing / review ticket: `<MARKETPLACE_LINK_OR_TICKET>`
- Repo: https://github.com/Prasannaverse13/decision-keeper

---

## Inspiration
Every team has a "why do we do it this way?" moment. The answer is buried in a Confluence ADR, a Jira comment thread or a PR review from last year. New people undo old choices, the same debate happens again, and bugs that a decision prevented come back. AI coding agents make this worse: they have no idea a choice was ever made.

## What it does
Decision Keeper is a Forge app and Rovo agent that:
1. **Finds decisions automatically** in Confluence pages, Jira comments and Bitbucket pull requests.
2. **Keeps each as a clean record:** what, why, rejected options, who, when, status, exact source quote and link. It merges duplicates and supersedes an older decision when a new one reverses it.
3. **Writes every decision into the Teamwork Graph**, linked to the people who made it and the Jira work it affects.
4. **Watches new work.** When a Jira work item or Bitbucket PR goes against a past decision, it raises a drift alert and posts one comment with the decision, the quote and the link.
5. **Answers "why did we pick X?"** in Rovo chat, in the Decision Log, or from any MCP client, always with source links.
6. **Takes assignments.** Assign a Jira ticket to *Decision Keeper Reviewer* and it reviews it for drift, comments, labels it `decision-checked`, and hands it back to the reporter if it conflicts.

## How we built it
![Architecture](https://raw.githubusercontent.com/Prasannaverse13/decision-keeper/main/docs/images/architecture.png)

One shared TypeScript service layer (`src/core`) that every entry point calls: triggers, Rovo actions, MCP tools, the assignable agent bridge and UI Kit resolvers.

- **Forge platform:** Node 26 runtime, KVS custom entities with 9 indexes (`decision`, `drift-alert`), plus a keyword index so search works without an LLM. Product event triggers (`avi:confluence:created/updated:page`, `avi:jira:created/updated:issue`, `avi:jira:commented:issue`), a daily `scheduledTrigger`, and an async-events `consumer` queue so each scan unit runs in its own invocation.
- **Forge LLMs:** `claude-haiku-5-5` by default (configurable) for strict-JSON extraction and drift judgement, behind a keyword pre-filter. A deterministic "adopts a rejected option / breaks a no-X rule" detector backs it up, so the app never depends on one hardcoded path.
- **UI Kit:** Jira issue panel, Confluence byline, Jira global page (Decision Log with stats, Ask why, filters, table, detail view, charts), Jira admin settings. Designed with Refero research: Linear-style property rows, color only for state, and every decision showing its source sentence.
- **Bitbucket:** Forge multi-app compatibility covers Jira + Confluence, so Bitbucket goes through its REST API with a workspace token in Forge secret storage, and a Bitbucket webhook calls a Forge web trigger.

### Bonus: Best Agents
- `rovo:agent` **Decision Keeper** with a prompt resource, conversation starters and six reusable `action` modules: `ask_why`, `list_decisions`, `get_decision`, `check_drift`, `record_decision`, `mark_superseded`.
- Two `rovo:skill` modules (`decision-drift-review`, `decision-archaeology`) that orchestrate those actions, reusable by other agents.
- `rovo:agentConnector` **Decision Keeper Reviewer** (A2A 1.0, JSON-RPC). A small remote (`remote/`) verifies the Forge Invocation Token against Forge JWKS, parses the `ISSUE_ASSIGNMENT` / `ISSUE_COMMENT_MENTION` payload, and calls the app's `agent-bridge` web trigger. It checks the invoking user's Browse permission, runs the drift check, posts one comment, labels the ticket, and reassigns to the reporter on conflict. It also answers chat questions with `askWhy`.

### Bonus: Best app with Atlassian MCP
`rovo:mcp` module **Decision Keeper** exposes the same six actions as MCP tools: to custom agents in Rovo Studio, and, once enabled by an admin, to Claude, Cursor or any MCP client at `https://mcp.atlassian.com/forge/<appId>` over OAuth 2.1. An open-source `docs/agent-skill/SKILL.md` teaches third-party agents to check drift before coding. A test keeps the tool contract, action inputs and manifest in sync.

### Bonus: Best Teamwork Graph integration
- **Writes:** a `graph:connector` module (`atlassian:document` objects) via `@forge/teamwork-graph`. Each decision becomes a document with owners = people who decided, and `issueIdOrKeys` associations that Teamwork Graph turns into "Jira work item associated with a document" links. Labels carry status and tags, and the content carries the supersede chain. Updates resync automatically and a connect event backfills everything.
- **Reads:** curated queries via `requestTeamworkGraph`: `jiraWorkItemHierarchy` + `jiraWorkItemLinkedExternalPullRequests` widen drift candidates with related work; `confluencePageOwners`, `confluencePageContributors` and `atlassianUserWorkItems` add people and work context to "why" answers and the detail view. `getObjectByExternalId` / index status confirm graph state in the UI.

### Bonus: Marketplace
Submitted for listing as a paid-via-Atlassian Forge app (multi-app compatible apps must be paid). Review ticket: `<TICKET>`. See `docs/MARKETPLACE.md`.

## Challenges we ran into
- **Bitbucket can't join a Jira + Confluence multi-app.** We bridged it with REST, a token in secret storage, and a webhook into a web trigger.
- **The assignable agent must be a remote A2A server.** We kept it a thin, tested translator so no business logic is duplicated.
- **LLMs paraphrase.** We validate every excerpt against the source text and fall back to the best-matching real sentence, so a quoted decision is always a real quote.
- **Never posting twice.** Alerts are keyed by decision and work item pair, triggers ignore our own comments and label edits, and content versions are marked as processed.

## Accomplishments we're proud of
- Every entry point shares one core, and 31 tests cover extraction, drift, supersede rules, manifest/MCP sync, the A2A remote, and the full demo story on the seed data.
- The app is useful without the LLM and better with it.
- Decisions show their exact source sentence, so people can trust them.

## What we learned
Rovo actions, skills, MCP and agent connectors compose well when actions are designed as small, typed tools with a one-line summary plus JSON.

## What's next
- Per-user visibility filtering of decisions extracted from restricted pages.
- Streaming A2A updates for long reviews.
- Decision review reminders when a decision gets old or keeps drifting.
- Multi-tenant agent remote (route each Jira site to its own bridge by cloud id).

## Built with
Atlassian Forge · Forge UI Kit · Forge LLMs (Claude) · Rovo agents · Rovo actions & skills · Rovo MCP · Rovo agent connector (A2A) · Teamwork Graph connector + API · Forge KVS custom entities · Forge async events · Jira · Confluence · Bitbucket Cloud REST · TypeScript · Node.js · jose · Vercel

## Screenshots to attach
0. Architecture diagram (docs/images/architecture.png)
1. Jira issue panel with drift alert (DK-1)
2. Confluence byline popup on ADR-003
3. Decision Log (stats + table)
4. Decision detail with history + Teamwork Graph section
5. Rovo chat: "Why did we pick Postgres?"
6. Assignable agent comment on DK-2 + `decision-checked` label
7. Bitbucket PR comment
8. Claude Code calling `ask_why` over MCP
9. Settings page
