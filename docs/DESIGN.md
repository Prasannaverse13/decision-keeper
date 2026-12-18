# Decision Keeper: UI design record

All UI is Forge UI Kit (`@forge/react`) on the Atlassian Design System, so ADS tokens are fixed.
Research (Refero) set hierarchy, density and patterns, not new colors or fonts.

## Research
- **Styles:** Linear ("instruments after midnight"), shadcn ("components as the canvas"). Taken: color only for state, sparse prose, product is the hero.
- **Screens:** Linear issue detail + properties panel (light), Linear issue list and settings/templates, GitHub public roadmap table, Cake Equity audit log, Ballpark archive table, OpenAI projects settings.

## Reference lock
- **Primary:** Linear's light issue-properties panel. Compact label/value rows, small uppercase section labels, thin dividers, lozenges for state only.
- **Borrowed:** GitHub roadmap (filter toolbar directly above a dense table, count line "N of M"); Cake audit log (colored status badge per row).
- **Signature detail:** every decision carries its source sentence as a left-ruled quote with a link. Superseded and reverted decisions are struck through, so history reads at a glance.
- **Rejected:** dashboard card clutter, gradients, decorative color, hero illustrations, extra copy.

## Decision ledger
| Decision | Source | Role rule | Why |
| --- | --- | --- | --- |
| Drift alerts first in the issue panel, as a warning SectionMessage with Acknowledge / Dismiss | Linear issue detail (state before detail), brief §16 | Warning color only for open conflicts | The panel exists to stop drift; conflicts must be seen before related info |
| Small uppercase section labels ("RELATED DECISIONS", "WHY", "HISTORY") | Linear properties panel | Subtlest text, never colored | Scan structure without heavy headings in a narrow panel |
| Source quote block: 2px left rule + quote + link | Brief rule "every decision has a source link"; editorial quote pattern | Neutral border, never accent | Makes the trust promise visible; differentiates from generic lists |
| Status lozenges: Active=success, Superseded=moved, Reverted=removed, Proposed=new | Cake audit log badges; ADS lozenge semantics | Lozenge = state only | One glance tells whether a decision still holds |
| Severity lozenges: High=removed (bold), Medium=moved, Low=default | ADS semantics | Red only for high severity | Keeps red rare so it means something |
| Strike-through superseded titles | Linear done/canceled treatment | Only for superseded/reverted | Shows decision history without a separate column |
| Decision Log: header -> 4 stat tiles -> Ask bar -> tabs -> filter toolbar -> table -> detail modal | GitHub roadmap, Linear changelog modal, brief §16 | Tiles neutral; only "open drift alerts" hint turns red | Answers "how healthy are our decisions" before details |
| "Ask why" bar on the log page | Product hook (Rovo answer in-page) | Neutral subtle surface | Same askWhy core as the agent; zero-setup demo of the AI |
| Settings: title + one-line description + bordered card of rows | Linear settings/templates, OpenAI project settings | Lozenge status per connection | Admin setup is a checklist; each section says why it exists |
| Empty states say what fills the view and the next action | Linear empty states, brief §16 | Plain copy, no illustration | Judges and new users never hit a dead end |
| Loading: spinner + verb ("Checking past decisions…") | craft rule: name the work | — | Communicates the LLM/graph step honestly |
