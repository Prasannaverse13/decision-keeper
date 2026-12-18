---
name: decision-archaeology
description: Explain why the team made a past technical or business choice using the Decision Keeper log, including who decided, what was rejected, what it replaced, and the source link. Use for "why did we pick X", "what did we decide about Y", or onboarding questions.
allowed-tools: ask_why get_decision list_decisions record_decision
metadata:
  app: decision-keeper
---

# Decision archaeology

Use this playbook for "why" questions and for onboarding people to past choices.

1. Call `ask_why` with the user's question in their own words.
2. If it returns decisions:
   - Answer in 2-4 plain sentences using only the returned records.
   - Then list each decision: **Title** (status, date) - why - rejected options - Source: link.
   - If the top decision has `supersedes` or `supersededBy`, call `get_decision` and explain the history in one line ("we moved from A to B in March because ...").
3. If nothing matches:
   - Try `list_decisions` with a likely tag (database, auth, api, logging, infra, frontend, security, testing).
   - If still nothing, say the log has no record and offer to save one with `record_decision` (title, why, rejected options).
4. Never invent a decision, a date, or a person. Always include source links.
