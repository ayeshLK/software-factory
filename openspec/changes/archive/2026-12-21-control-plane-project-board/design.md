## Context

See proposal.md for the motivation. Today the dashboard is three exported strings in `src/control-plane/page.ts`:
- `dashboardCsp`, the CSP header;
- `dashboardPage`, the HTML with an inline `<style>`;
- `dashboardScript`, served as `/app.js`.

`src/control-plane/server.ts` serves them and the read-only JSON API. The run list entries come from `summarizeRun` (`src/trace/events.ts`):
- `id`, `state`, `reason` and `request`
- `tasksDone`, `tasksTotal` and `calls`
- `pullRequestUrl`, `createdAt`, `updatedAt` and `waiting`

The run detail is the full `run.json`, which includes `change`, `workspace.branch`, `workspace.baseBranch` and `plannerKind`. Events carry `ts`, `type`, `taskId`, `gate`, `ok` and `costUsd`. `/api/report` returns `aggregate()` from `src/trace/report.ts`: `firstPass` per role (`units` and `firstPass`) and `cost.total`.

Existing tests (`test/control-plane-page.test.ts`) pin these rules on the served page and script:
- no external URLs
- no inline script or handlers
- no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` or `eval(`
- `textContent` is used
- polling every 3000 ms
- no `<form`, no `<button`
- no non-GET methods

## Goals / Non-Goals

**Goals:**
- A modern board in the style of a GitHub project board, with a slide-in detail panel, a keyword filter and a summary strip, as described in the proposal's Requirements Brief.
- Keep every security property of the existing dashboard.
- Make the board logic unit-testable without a browser.

**Non-Goals:**
- API, server, CSP, token or dependency changes.
- Actions from the UI, drag-and-drop, cost per card, and plan, diff or evidence content.
- A bundled web font or any CSS or JS framework.

## Decisions

1. **The page stays in `page.ts` as strings, plus a separate pure-logic string.**
   - A new `src/control-plane/board.ts` exports `boardLogic`, a plain-JavaScript source string that defines pure functions:
     - `columnFor(state)` and the `COLUMNS` table (key, name, subtitle, icon)
     - `groupRuns(runs)`, which groups by column and sorts by `updatedAt` descending, then by id
     - `matchesFilter(run, text)`
     - `progress(done, total)`, which returns `{ ratio, text }`
     - `relativeTime(iso, now)`
     - `runTitle(run)`
     - `decisionCommands(id)`, which applies the existing shell quoting
     - `safeLink(url)`
     - `summary(runs, report)`, where the overall first-pass rate is Σ`firstPass` / Σ`units`, or `n/a`
     - `parseFragment(hash)` and `buildFragment({ token, run })`
     - `reportedCost(events)`
   - `dashboardScript` becomes `boardLogic + uiScript`, so the served `/app.js` is still one file from the same origin.
   - Tests load `boardLogic` with `node:vm` (`runInNewContext`) and call the functions directly. This gives real unit tests with no DOM library and no new dependency.
   - We chose this over `Function.prototype.toString` of compiled TS, which breaks under coverage instrumentation, and over adding jsdom or happy-dom, which goes against AGENTS.md's "no dependency without a clear need".

2. **DOM is built only with `createElement`, `createElementNS` and `textContent`.** Run data (request text, reasons, ids) is untrusted text, and the existing ban on `innerHTML` and similar calls stays. Inline SVG icons are built with `createElementNS` from small path-data tables in the script, or placed as static `<svg>` in the HTML for column headers. Either way, no markup is built from strings at runtime.

3. **Styling uses CSS custom properties.**
   - Tokens (surface, border, text, muted, accent) and one colour per status are defined on `:root`. The default is dark, and `@media (prefers-color-scheme: light)` switches to light.
   - Fonts are the system stack only.
   - The layout is CSS grid or flex. Columns are `minmax(18rem, 1fr)`, and the board scrolls sideways. Column headers are sticky.
   - Animations (the panel slide, hover) are turned off under `prefers-reduced-motion: reduce`.
   - The style stays in the inline `<style>` element. The CSP already allows `style-src 'unsafe-inline'`, so the CSP is unchanged.

4. **The detail panel is an `<aside role="dialog" aria-modal="true">` with a backdrop.**
   - Opening it saves the card that opened it. While open, it keeps Tab focus inside, and Esc, the close button or a backdrop click closes it, returning focus to that card.
   - The run id lives in the fragment (`#token=…&run=…`) and is updated with `history.replaceState`, so it does not fill the browser history. A `hashchange` listener opens or closes the panel to match.
   - We use `<aside>` instead of `<dialog>` so focus handling and fragment syncing stay under our control and behave the same in every browser.

5. **Refresh.**
   - The existing `setTimeout(refresh, 3000)` loop is kept. Each tick fetches `/api/runs` and `/api/report`, and, when the panel is open, `/api/runs/<id>` and `/events`.
   - The board is re-rendered with `replaceChildren`. The filter input is outside the re-rendered area, and the panel body's `scrollTop` is saved and restored, so the user's context survives each tick.
   - A request counter (as today) discards stale detail responses.
   - When `/api/report` fails, only the summary strip shows `n/a`.

6. **Buttons.** Copy and close are `<button type="button">`. Copy uses `navigator.clipboard.writeText`; 127.0.0.1 counts as a secure context. If that fails, the command text is selected and the button reports "Select and copy". The scenario in `test/control-plane-page.test.ts` that bans `<button` is updated to follow the MODIFIED "Read-only control plane" requirement: no `<form`, no non-GET method, no `XMLHttpRequest` or `WebSocket`, and the only network call goes through the `read()` helper.

7. **Event icons** are chosen by event type prefix (for example: role or harness calls, gate results, state changes, and others). Unknown types get a generic dot. Gate events with `ok === false` show a "failed" label and a red mark. Those with `ok === true` show "passed".

## Risks / Trade-offs

- [The page renders untrusted request and reason text] → Use only `textContent` and `createElement`, keep the existing static test that bans HTML-injection APIs, and pass PR links through the `http`/`https` check.
- [More client code makes the test that the page carries no run data more important] → The page and script are still static strings with no run data, and the existing test keeps covering that.
- [Visual quality can't be fully covered by automated tests] → The behaviour is covered by logic unit tests and checks on the served markup. The final task includes a manual check in a browser in both themes, which the reviewer records.
- [Changing the `<button` ban changes a pinned security test] → The change is backed by the MODIFIED requirement, and the replacement assertions are stricter about how requests are made.

## Risk

medium: no API, server, CSP or token changes, but the dashboard page holds the access token and renders untrusted run text, and one pinned security test is changed.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license headers: `npm run license:check`
- dependency licenses: `npm run deps:check`
- specs: `openspec validate --specs --strict`
- change: `openspec validate control-plane-project-board --strict`

## Assumptions

- The board columns map 1:1 to the seven run states. There is no separate "coding" column, because run state does not tell coding apart from review or verification inside `building`.
- A run's title is its request text, falling back to the run id. Fetching `change` for every card would need an extra request per run, so `change` is shown only in the detail panel.
- No custom web font is bundled. The system font stack is used, as confirmed with the user, so `font-src 'none'` stays.
- No API changes: cost per card is out of scope, and the total cost comes from `/api/report`.
- The overall first-pass rate in the summary strip is Σ`firstPass` / Σ`units` across all roles in `/api/report`.
- The dark theme is the default when the system expresses no preference.
- Visual layout and theming are checked by hand in a browser. Automated tests cover logic, markup structure and the security rules, and no DOM or browser test library is added.
- Clipboard copy may fail in some browsers. When it does, the fallback selects the text and no other behaviour depends on the clipboard.
- `docs/control-plane.md` is updated to describe the board, and `CHANGELOG.md` is left to release-please.
