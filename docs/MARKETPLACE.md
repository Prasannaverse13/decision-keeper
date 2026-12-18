# Marketplace: listing Decision Keeper

Goal for Codegeist: **submit for listing** and paste either the listing URL or the review ticket link into Devpost. Source: developer.atlassian.com/platform/marketplace/listing-forge-apps.

## 0. Constraints that shape the listing
- The app is **multi-app compatible (Jira required, Confluence optional)**. Such apps "can only be listed on Marketplace as paid apps", so list it as **Paid via Atlassian** with the standard free trial. `app.licensing.enabled: true` is already in `manifest.yml`.
- It uses Forge LLMs and egress (`api.bitbucket.org`, the agent remote), so it is **not** "Runs on Atlassian". Declare both egress targets in the Privacy & Security tab.

## 1. Production deploy and share link (needed for judges as well)
```powershell
$env:DK_AGENT_URL = "https://<your-remote>.vercel.app"
forge deploy -e production
forge install --site <site>.atlassian.net --product jira -e production
```
Developer console (developer.atlassian.com/console/myapps) > Decision Keeper > **Distribution** > Edit sharing:
- Distribution status: **Sharing**
- App name, vendor/support contact, privacy policy URL (the repo README section works), terms (MIT)
- Copy the **installation link** for Devpost.

## 2. Become a Marketplace partner (one time)
marketplace.atlassian.com/manage > create a vendor/partner profile (name, contact, support URL). Accept the Marketplace Partner Agreement.

## 3. Create the listing
Partner portal > **Create a listing** > select Forge app *Decision Keeper* (production environment).

**Listing copy**
- **Name:** Decision Keeper
- **Tagline (≤ 80):** Remember why your team decided, and catch work that goes against it.
- **Summary:** Decision Keeper finds team decisions in Confluence, Jira and Bitbucket, keeps them with the reason and source link, links them into the Teamwork Graph, and warns when new work drifts from them. Ask the Rovo agent "why did we pick X?", assign tickets to it for a decision review, or use it from any MCP client.
- **Highlights (3):**
  1. *Decisions found for you:* ADRs, Jira comments and PR threads become clean records with why, rejected options, who and the exact source quote.
  2. *Drift alerts where work happens:* the issue panel, one comment per conflict, and PR comments, never twice.
  3. *Agents that know your history:* Rovo agent, assignable reviewer agent and MCP tools all answer with source links.
- **Categories:** Software development · Artificial intelligence · Documentation
- **Keywords:** ADR, architecture decision record, decision log, drift, Rovo, agent, MCP, Teamwork Graph
- **Pricing:** Paid via Atlassian, free trial. Suggested: free for 10 users.
- **Support:** GitHub issues on the repo + support email.

**Media:** 1 hero (Decision Log), 4 screenshots (issue panel alert, detail view, Rovo answer, agent review comment), 1 video (the demo).

## 4. Privacy & Security tab (answers)
| Question | Answer |
| --- | --- |
| Data stored | Decision records (titles, reasons, source quotes, links, account ids) and drift alerts in Forge storage. Settings, the Bitbucket token and the web trigger secret are in Forge secret storage. |
| Data residency | Forge hosted storage; follows the required Jira app's pinned location. |
| Egress | `api.bitbucket.org` (only if an admin adds a token) to read PRs and post comments. The agent remote (A2A) receives the work item key and invoking user account id, returns markdown, and persists nothing. |
| AI | Forge LLMs (Atlassian-hosted Claude). No third-party AI providers. |
| Auth | Remote verifies Forge Invocation Tokens (JWKS, audience, issuer). Web triggers use a rotatable shared secret. |
| Logging | No personal data in logs beyond ids in error messages. |
| Deletion | Uninstall deletes Forge storage. Graph objects are deleted via the connector (`deleteObjectsByExternalId`) and when the connection is removed. |

## 5. Submit
**Submit for approval.** You receive a review issue in Atlassian's tracker (a link like `https://ecosystem.atlassian.net/browse/AMKTHELP-xxxxx` or a partner-portal review URL). **Copy that link into Devpost** (`docs/DEVPOST.md` > Links).

## 6. Before resubmitting after review feedback
- Keep scopes minimal (`manifest.yml` > permissions). Every scope is used: Jira read/write (issues, comments, labels, assignee), Confluence read (pages, comments, spaces, search), Teamwork Graph object write and graph read, storage.
- `app.rovo` metadata is already in the manifest (required for `rovo:skill`/`rovo:mcp` from Jan 5 2027).
