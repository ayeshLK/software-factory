## 1. Board logic

- [x] 1.1 Add `src/control-plane/board.ts` exporting `boardLogic`, a plain-JS source string with these pure functions:
  - `COLUMNS` and `columnFor`
  - `groupRuns` (newest-updated first, ties by id; unknown states dropped)
  - `matchesFilter` (case-insensitive over id, request, state and reason; blank matches all)
  - `progress` (`3 / 6 · 50%`, safe at 0 tasks)
  - `relativeTime` (`5 min ago`)
  - `runTitle` (falls back to the id)
  - `decisionCommands` (with the existing shell quoting)
  - `safeLink` (http/https only)
  - `summary` (`n/a` when there are no units)
  - `parseFragment` and `buildFragment`
  - `reportedCost`

  Verified by a new `test/control-plane-board.test.ts` that loads the string with `node:vm` and covers every scenario of the board, ordering, card, decisions, filter, summary and fragment requirements. (depends: none)

## 2. Page and visual design

- [x] 2.1 Rewrite `dashboardPage` in `src/control-plane/page.ts`:
  - **Header:** a title, the summary strip and the "Filter by keyword" input.
  - **Board:** seven static column sections in lifecycle order, each with an inline SVG status icon, the name, a count and a subtitle, and the Needs you column visually set apart.
  - **Detail panel:** a hidden `<aside role="dialog" aria-modal="true">` with a backdrop, a close button, a main area and a sidebar.
  - **Status region:** a `role="status"` element.
  - **Styles:** an inline `<style>` with colour tokens, dark by default, a `prefers-color-scheme: light` override, a `prefers-reduced-motion` rule, sticky column headers, sideways board scrolling and system fonts only.
  - **Decision commands:** the `software-factory approve` and `software-factory reject` template stays in the page.

  Verified by extending `test/control-plane-page.test.ts`:
  - the column names appear in order
  - the colour-scheme and reduced-motion rules are present
  - there is no `@font-face` and no external `url(`
  - a `role="status"` element is present

  The existing no-external-resource, no-inline-script and no-run-data tests must still pass. (depends: none)

## 3. Board behaviour

- [ ] 3.1 Rewrite the UI part of `dashboardScript` (served as `boardLogic + ui`) to:
  - render the board and keyboard-focusable cards (id, title, progress bar and text, calls chip, PR link via `safeLink`, relative time, reason) using only `createElement`, `createElementNS` and `textContent`
  - render the Needs you cards with the approve and reject commands and `type="button"` copy buttons (clipboard, with a select-text fallback)
  - apply the keyword filter to the cards and column counts
  - fill the summary strip from `/api/runs` and `/api/report`, showing `n/a` when the report fails
  - keep the 3000 ms refresh loop without resetting the filter

  Update the read-only test in `test/control-plane-page.test.ts` to follow the MODIFIED "Read-only control plane" requirement:
  - it no longer bans `<button`
  - it still bans `<form`, non-GET methods, `XMLHttpRequest` and `WebSocket`
  - it asserts that `fetch` is used only inside the `read` helper

  Verified by `npm run test`, which runs the existing script checks (bearer token, `location.hash`, 3000 ms, no HTML-injection APIs) and the new assertions. (depends: 1.1, 2.1)

- [ ] 3.2 Add the detail panel to the script:
  - **Opening and closing:** open on card click or Enter/Space. Close on Esc, the close button or a backdrop click, returning focus to the card. Keep Tab focus inside the panel while open.
  - **Fragment:** sync `run=<id>` in the fragment with `history.replaceState`, open from the fragment on load and on `hashchange`, and drop `run` on close while keeping `token`.
  - **Content:**
    - the title, id and state pill
    - the full request and reason
    - the decision commands when waiting
    - the task list with status icons, attempts and progress
    - an event timeline with per-type icons, relative and exact times, task, gate and failed or passed marks
    - a sidebar with the state, change, branch → base branch, planner, created and updated times, calls, `reportedCost` and the PR link
  - **Refresh:** refresh the panel in place each tick, keep `scrollTop`, discard stale responses, and show a "could not be loaded" message when the run returns 404.

  Verified by `npm run test`. The vm-based tests cover `parseFragment`, `buildFragment` and `reportedCost`, and the script checks assert handlers for `Escape`, `hashchange` and `replaceState` and the `/events` path. (depends: 3.1)

## 4. Docs and final check

- [ ] 4.1 Update "What the dashboard shows" in `docs/control-plane.md` to describe the board columns, cards, filter, summary strip, detail panel and copy buttons, and keep the read-only note. Then run `npm run ci` and `openspec validate --specs --strict`, and check by hand in a browser (`software-factory serve`, dark and light themes, a narrow window, keyboard only) that the board, filter and panel behave as specified. Verified by both commands passing and the manual check being recorded in the PR description. (depends: 3.2)
