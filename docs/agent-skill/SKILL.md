---
name: decision-keeper
description: Look up why a software team made past decisions and check new work for drift, using the Decision Keeper MCP server on an Atlassian site. Use for "why did we choose X", "does this ticket/PR conflict with anything", or "record this decision".
---

# Decision Keeper (third-party agent skill)

Connect the Decision Keeper MCP server first (Claude Code example):

    claude mcp add --transport http decision-keeper https://mcp.atlassian.com/forge/<appId>

Sign in when prompted, pick the Atlassian site, approve the tools.

## Tools
- `ask_why(question)`: answers from the decision log with source links.
- `list_decisions(tag?, status?, product?, query?, limit?)`
- `get_decision(decisionId)`: rationale, people, linked work, supersede chain, drift alerts, Teamwork Graph links.
- `check_drift(issueKey? | prId?)`: prId is `repo#id`.
- `record_decision(title, rationale?, alternatives?, tags?, sourceUrl?)`
- `mark_superseded(decisionId, newDecisionId)`

## How to use
1. "Why" questions: call `ask_why`. Answer in 2-4 sentences, then list decisions as **Title** (status, date) - why - source link.
2. Before writing code for a Jira ticket or opening a PR: call `check_drift`. If conflicts come back, stop and tell the user which decision is at risk, with its link, before continuing.
3. When the user states a lasting choice and asks to save it: `record_decision`. Report if it superseded an older one.
4. Never invent decisions. Every decision you mention must include its source link.
