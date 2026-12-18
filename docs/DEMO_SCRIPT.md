# Decision Keeper: demo script (4:45)

One story, end to end: a new developer is about to undo a decision nobody remembers.

**Before recording**
- Seed ran (`node seed/seed.ts`) and Settings > Run full scan finished. The Decision Log shows about 7 decisions.
- Teamwork Graph connector is connected (Settings > Status shows *Connected*).
- Remote agent env vars are set (assign once to test).
- Tabs open: Decision Log · DK-1 · DK-2 · Rovo chat · Confluence ADR-003 · Settings · Claude Code terminal · Marketplace listing/review ticket.
- Browser zoom 110%, notifications off.

| Time | Screen | Say | Do |
| --- | --- | --- | --- |
| 0:00 | DK-1 "Add MongoDB cache for sessions" (panel collapsed) | "Priya joined last month. She wants to cache sessions in MongoDB. Seems reasonable, except the team dropped MongoDB a year ago. Nobody on this ticket remembers why. That is how old debates come back and old bugs return." | Scroll the description slowly. |
| 0:30 | Decision Log | "Decision Keeper read our Confluence pages and Jira comments and found these decisions by itself. Each one has what, why, who, when, and the exact sentence it came from." | Point at stats row. Filter tag = database. Open *Use PostgreSQL instead of MongoDB*: why, rejected MongoDB, source quote, decided by, history. |
| 1:05 | Same modal, Teamwork Graph section | "Each decision is also written into the Teamwork Graph, linked to the people who made it and the work it affects, so Rovo and every Atlassian app can use it." | Show *In the graph* lozenge and people. |
| 1:15 | DK-1 | "Back on Priya's ticket. The Decision Keeper panel already caught it: high-severity drift against ADR-001, with the quote and the link. It commented once, so the whole team sees it." | Expand the panel, show alert + comment. Click *Acknowledge*. |
| 1:45 | DK-2 "Build custom password login" | "You can also hand a ticket to Decision Keeper like a teammate." | Assign to *Decision Keeper Reviewer*. Wait for the agent status, then refresh. |
| 2:05 | DK-2 after review | "It reviewed the ticket, found the conflict with our OAuth decision, listed related decisions, suggested a next step, labelled it decision-checked, and handed it back to the reporter." | Show comment, label, assignee change. |
| 2:30 | Rovo chat, Decision Keeper agent | "Anyone can just ask." | Type "Why did we pick Postgres?" Show answer with ADR link. Then "Record a decision: use Kafka for order events instead of polling, because we need replay." Show it saved. |
| 3:00 | Confluence: ENG > ADR-003: API style | "It works where decisions are written, too. On this ADR page the byline shows the decision Decision Keeper recorded from it. It also reads Bitbucket pull requests through a workspace token and webhook, set up in Settings." | Click **Decisions** in the page byline to show the popup with the quote and link. Then briefly show Settings > Bitbucket section. |
| 3:30 | Decision Log > detail of REST decision > Drift alerts; then Insights tab | "Every alert ties a decision to the work that drifted, and the graph links decision, people and work together." | Show drift alerts tab, then Insights charts. |
| 4:00 | Claude Code terminal | "The same tools are an MCP server. Here is Claude Code calling ask_why on this live site." | Run `claude` then "use decision-keeper ask_why: why do we use REST for public APIs?" Show tool call + answer with link. |
| 4:25 | Marketplace listing / review ticket, then Decision Log | "Decision Keeper is submitted to the Atlassian Marketplace. It helps new joiners understand why, keeps reviewers from re-arguing settled choices, and keeps AI agents from undoing them. Decisions, kept." | Show listing status, end on the log. |

**Backup lines if something is slow**
- Agent still working: "It runs as a remote A2A agent. While it finishes, here is the same check from the panel," then press *Run drift check*.
- LLM slow: the heuristic path gives the same result for the seed data.
