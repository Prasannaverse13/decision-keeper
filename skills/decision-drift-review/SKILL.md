---
name: decision-drift-review
description: Review a Jira work item or Bitbucket pull request against the team's recorded decisions and explain any conflicts with source links. Use when someone asks whether a ticket or PR goes against an earlier choice, or before starting risky work.
allowed-tools: check_drift get_decision list_decisions
metadata:
  app: decision-keeper
---

# Decision drift review

Use this playbook when a user shares a work item or pull request, or asks "does this conflict with anything we decided?".

1. Identify the target.
   - Jira: an issue key like `DK-12`. If the user is viewing an issue and gives no key, call `check_drift` with no inputs; the current issue is used.
   - Bitbucket: a pull request written as `repo#id`, e.g. `web-api#7`. Pass it as `prId`.
2. Call `check_drift`.
3. If `conflicts` is empty: say no recorded decision conflicts, and list up to three `relatedDecisions` (title + link) the user should keep in mind.
4. If there are conflicts, for each one, highest severity first:
   - **Severity** - decision title linked to its source URL - the one-sentence reason.
   - Call `get_decision` for the top conflict to add *why* the team chose it and who decided.
5. If the user asks what else the team decided on the same topic, call `list_decisions` with the conflict's tag (for example `database`) and status `active`, and list the results with their links.
6. Finish with one suggested next step:
   - talk to the people who decided, or
   - if the decision has changed, record the new decision (it supersedes the old one), or
   - rescope the work.

Rules
- Every decision you mention must carry its source link.
- Do not call something a conflict unless `check_drift` returned it.
- If `check_drift` returns an error saying Bitbucket is not connected, tell the user an admin must add a Bitbucket token in Decision Keeper settings.
