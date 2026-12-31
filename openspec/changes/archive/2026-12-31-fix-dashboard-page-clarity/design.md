## Context

The dashboard is one HTML string with inline styles and one script string in `src/control-plane/page.ts`. Tests run the script in `node:vm` against small DOM stand-ins (`test/support/dashboard.ts`) and match the styles as text; there is no browser.

## Goals / Non-Goals

**Goals:** the behaviour in the delta spec, all in `src/control-plane/page.ts`.

**Non-Goals:** the server, the API, the CLI, `docs/`, a retry button, a stale mark on the detail panel, errors for metrics or reports, request timeouts, and resizable or saved columns.

## Markup and text contract

Tests and code both use these names and texts.

| What | Name or text |
| --- | --- |
| Card title button | `button.card-title`, as today; it opens the panel and takes focus |
| Card title text | one `span` with the class `card-title-text`, the only child of the button; the button has no text of its own |
| Reject explanation | `#decision-explanation`: `Rejecting marks the run as failed. It cannot be reopened. Its branch stays unchanged.` |
| Confirm button | `#decision-confirm`: `Reject run` for reject, `Confirm` for approve and finish |
| Refresh warning | `#refresh-warning`, directly after `#status`, with `role="alert"`; its text is empty when there is no warning |
| Warning after a success | `The last refresh failed, so these runs may be out of date. Last successful refresh: <time>. Error: <message>` |
| Warning before any success | `The runs could not be loaded. No refresh has succeeded yet. Error: <message>` |
| `<time>` | `toLocaleString()` of the `Date` taken when the last successful run list arrived |

## Decisions

- **Title text in its own element.** The three-line limit goes on a `span` inside the button, because browsers do not reliably apply `-webkit-line-clamp` to a button itself.
- **Title cut with CSS.** The title text uses the same `-webkit-line-clamp: 3` declarations as `.card-reason`, so the page keeps the whole text and nothing is measured.
- **One rule for every title.** Approved titles get the same limit, because one that fits in three lines looks the same with it.
- **Dialog text set on opening.** `openDecision` sets the explanation and the confirm label for each action every time, so nothing is left over from an earlier dialog.
- **Finish text unchanged.** The finish explanation keeps its present wording, because only the reject dialog changes.
- **Separate warning element.** The warning has its own element, which only `refreshBoard` and a token change write, so filter and copy messages cannot replace it.
- **Warning uses the present `announce` helper.** It writes only when the text differs, so an identical failure every three seconds is announced once.
- **Date as well as time.** A dashboard can stay open overnight, and a time alone would then be ambiguous.
- **Absolute time.** A relative time would change the text and be announced again and again.
- **Status line before the first load.** Until a run list has loaded, `renderBoard` leaves the status line alone; a failed first refresh empties it, and a token change sets it to `Loading runs…`, because the page cannot yet know whether there are runs.
- **Token change resets the warning.** The warning and the last refresh time belong to the old session, so both are cleared.
- **Equal flexible columns.** Every column is `flex: 1 0 15rem; min-width: 15rem`, because equal bases and growth give equal widths whatever the columns hold.
- **15rem minimum.** Seven such columns, the gaps and the padding fit in 1920 pixels, and one fits in 390 pixels.
- **No empty mark.** `data-empty`, its styles and the script that sets it are removed, because nothing uses them any more.

## Risks / Trade-offs

- At 1366 pixels the board scrolls sideways more often than with narrow empty columns. The person chose this for steady widths.
- Cards can be narrower than the previous 18rem minimum, so titles and commands wrap more.
- Layout cannot be measured in the tests. Before merging, look at the page at 1366 and 390 pixels, with a long request and with one long unbroken string, and at 1920 pixels for the columns.

## Risk

low: only the page the dashboard serves changes; the API, decisions, token handling and stored data do not.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license headers: `npm run license:check`
- dependency licenses: `npm run deps:check`

## Setup

- install: `npm ci`

## Red check

- test: `npx vitest run {testFiles}`

## Assumptions

- When the first load fails, the warning says that no refresh has succeeded yet, and the status line shows neither `Loading runs…` nor `No runs yet.`
- A failed metrics (report) request alone is not a failed refresh and shows no warning, as now.
- When the address has no token, the present hint stays in the status line, because no refresh was attempted.
- A token change clears the warning and the last refresh time.
- Widths of 1366, 390 and 1920 pixels are checked by a person, because the tests have no browser and no browser dependency is added.
- The column widths were calculated from the styles; no screenshot of the live dashboard could be taken during planning.
- `docs/control-plane.md` is not updated, because the request limits which files change, and nothing in it becomes wrong.
