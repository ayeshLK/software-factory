## Context

The dashboard is one HTML string and one script string in `src/control-plane/page.ts`, with pure logic in `src/control-plane/board.ts`. Tests run the real script in `node:vm` against small DOM stand-ins (`test/support/dashboard.ts`) and read the served markup and styles as text; there is no browser.

`GET /api/runs` already gives each run's `state`, `resumeTo`, `driving` and `finishedAt`. `GET /api/runs/<run>` gives `resumeTo` but not `driving`, so the panel takes that from the run list, as its decision buttons do today.

## Goals / Non-Goals

**Goals:** the behaviour in the delta spec, in the two files above, and `docs/control-plane.md` brought up to date.

**Non-Goals:** the server, the API, the CLI, card layout and colours, the rest of the detail panel, notifications, new live regions, and how often the page refreshes.

## Markup and text contract

Tests and code both use these names and texts. `<state>` is `awaiting_plan_approval`, `awaiting_human` or `failed`.

| What | Name or text |
| --- | --- |
| Shortcut | `<button type="button" id="shortcut-<state>">` in the page header, with the column's name as text |
| Shortcut count | `#shortcut-count-<state>`, an element inside the button that holds only the number or `n/a` |
| Column heading | `#heading-<state>`, as today, with `tabindex="-1"` on all seven |
| Clear button beside the filter | `<button type="button" id="clear-filter" hidden>` in the page header, outside the filter's `label`, reading `Clear filter` |
| Hidden column message | one `li` with the class `filter-notice`, the only child of the column's `.cards` list, holding the text in a `p` and a `button` reading `Clear filter` |
| Hidden column text | `Runs hidden by the filter: <n>.` |
| Status line, filter set | `Showing <shown> of <all> runs.` |
| Status line, nothing matches | `No runs match the filter. Showing 0 of <all> runs.` |
| Status line, no filter or no runs | as today: `1 run shown.`, `3 runs shown.`, `No runs yet.` |
| Panel, plan not driven | `Answer the plan approval in a terminal.`, then the `resume` command as `commands(...)` builds it |
| Panel, plan driven | `Answer the plan approval in the terminal that runs it.` |
| Panel, ship approval | `Ship approval is decided with these terminal commands.`, in the `Decision commands` section, before the commands |
| Panel, no tasks | `No tasks yet`, in the `Tasks` section |

Activating a shortcut calls `scrollIntoView({ block: "start", inline: "start" })` on the column's `section`, found with `board.querySelector('[data-state="<state>"]')` as `renderBoard` does, and then `focus({ preventScroll: true })` on `#heading-<state>`, found with `document.querySelector`.

## Decisions

- **Counts equal the unfiltered columns.** Driven, ship-approval and finished runs are all counted, because a shortcut that disagrees with the column it leads to would confuse; the user chose this for finished failed runs, knowing that the number does not drop after a clean-up.
- **Buttons, not links.** The URL fragment holds the token and the open run, so an anchor link would break it; native buttons give mouse, touch, Enter and Space.
- **Shortcuts outside the summary list.** They go in their own labelled group in the header, because a `dl` cannot properly hold buttons.
- **Counts are written by `renderBoard`.** It runs as soon as the run list arrives, so a slow or failed report cannot delay them; before a list has loaded for the token it writes `n/a`, ahead of its present early return.
- **`waiting` leaves `summary()`.** Its element is gone, and the loop that fills the figures would otherwise fail on the missing element.
- **Scroll the section, focus the heading.** The heading sits in a sticky header, and scrolling to a stuck element can leave the column's first cards out of view.
- **No smooth scrolling.** An instant jump needs no exception for people who prefer reduced motion.
- **Visible focus after a click.** The styles outline a focused column heading with `:focus`, not only `:focus-visible`, so that a mouse or touch user also sees where the shortcut led.
- **All headings get `tabindex="-1"`.** One template builds all seven columns, and -1 adds no tab stop.
- **Message in the column.** It comes directly after the focused heading, so the clear button is the next tab stop and is in view at every width.
- **Message as a list item.** The served markup and the column's own attributes stay the same for every column, as the equal-width requirement and its tests demand.
- **One remembered column.** The script remembers the last activated shortcut's state until the filter text changes, and `renderBoard` derives the message from it, so refreshes keep or drop it without extra bookkeeping.
- **The message's button survives a refresh.** The same `li` is reused while the message applies, because replacing it would drop keyboard focus every three seconds.
- **Count in the status line.** The line already reports the number of runs shown and is already announced, so no live region is added; a copy message replaces it until the next refresh, as today.
- **Clear button only on an empty result.** It appears when it is needed, and the search input keeps its own clear control in browsers that have one.
- **Focus after clearing.** The used button disappears, so focus goes to the filter input or to the chosen column's heading instead of being lost.
- **Column name via `columnFor`.** The filter reads the same name the board shows, and a run with an unknown state has no name and must not fail.
- **No guidance until driving is known.** A run that is missing from the loaded run list gets neither text, so a second `resume` is not offered by mistake; the next refresh fills it in.
- **Plan guidance directly after the identity line.** It comes before the Request section, so a long request cannot push it out of view.
- **`progress()` unchanged.** Cards keep `0 / 0 · 0%`, because card layout is out of scope; only the panel replaces it.

## Risks / Trade-offs

- Filtering by column name makes short words match more: `plan` now finds runs in Plan approval through the name as well as the raw state.
- The run list and the detail come from separate requests, so the driving status can be one refresh old. The driver lock still refuses a second `resume`.
- Scrolling and layout cannot be measured in the tests. Before merging, a person looks at the page at 390 and 1366 pixels and uses each shortcut by keyboard and by touch or mouse.

## Risk

low: only the page that the dashboard serves changes; the server, the API, decisions, token handling and stored data do not.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- license headers: `npm run license:check`
- dependency licenses: `npm run deps:check`
- tests 1 of 2: `npm run test -- --shard=1/2`
- tests 2 of 2: `npm run test -- --shard=2/2`

## Setup

- install: `npm ci`

## Red check

- test: `npx vitest run {testFiles}`

## Assumptions

- "Ship approval" means a run in `awaiting_human` whose resume state is `shipping`, as the present spec and the server define it.
- A plan approval of a driven run is treated as waiting in a terminal, even during the short time in which a process started by the dashboard pauses at it.
- The number of all runs in the status line is the same as the header's Runs figure.
- The note and texts in the contract above are final wording.
- `docs/control-plane.md` is updated, because its description of the summary strip, the filter and the panel would otherwise be wrong.
- Widths of 390 and 1366 pixels are checked by a person, because the tests have no browser and no browser dependency is added.
