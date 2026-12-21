## Why

The control-plane dashboard started by `software-factory serve` is a flat, plain-text list of runs with a separate dropdown for details. It is hard to see at a glance which runs are planning, building, waiting for a person, shipping, done or failed. Runs that need a human decision are easy to miss. The aggregate report served by `/api/report` is never shown. Users want a modern project board, like a GitHub project board: each run is a card in a column for its state, and clicking a card opens a side panel with the run's full details.

## What Changes

- Replace the dashboard's run list with a board of seven columns, one per run state, in lifecycle order: Planning, Plan approval, Building, Needs you, Shipping, Done, Failed. Each column header shows a status icon, a name, a count and a one-line subtitle.
- Show each run as a card with:
  - the run id
  - the request text as the title
  - a task progress bar
  - chips for calls and the pull request
  - a relative "updated" time
  - the reason, on waiting and failed runs
- Make the Needs you column stand out. Its cards show the `approve` and `reject` commands, each with a copy button.
- Add a "Filter by keyword" bar that filters cards by id, request, state or reason, with column counts that reflect the filter.
- Add a summary strip with the total number of runs, runs needing a person, first-pass rate and total reported cost, taken from the existing `/api/report`.
- Replace the run `<select>` and the details section with a slide-in detail panel. It shows the request, the reason, the decision commands, the task list with progress, an event timeline and a metadata sidebar. Esc, a close button or a click outside closes it. The open run is kept in the URL fragment.
- Give the page a modern visual design: a dark theme by default and a light theme that follows the system setting, system fonts, inline SVG icons, consistent status colours, a design that works from the keyboard and with screen readers, and support for reduced motion.
- Clarify the read-only requirement: the page may contain buttons that send no request (copy, close). It still contains no form, and no control that sends a non-GET request.
- No API, server, CSP or dependency changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `control-plane`: the dashboard becomes a project board with a detail panel, a filter and a summary strip. The read-only requirement's dashboard scenario is clarified to allow buttons that send no request.

## Impact

- Code: `src/control-plane/page.ts` (HTML, CSS and the served `app.js`), and possibly a new pure-logic module next to it.
- Tests: `test/control-plane-page.test.ts` is updated to match the clarified read-only scenario. New tests cover the board logic and the served markup.
- Docs: `docs/control-plane.md` ("What the dashboard shows").
- Unchanged:
  - the API endpoints and their responses
  - the server and its security headers, including the CSP
  - the token handling
  - the package dependencies

## Requirements Brief

**Type:** improvement (UI/UX of the existing `serve` dashboard).

**Desired outcome:** A modern board in the style of a GitHub project board. Each run (a plan being carried out) is a card in a column for its state. Clicking a card opens a side panel with the run's full details, as in the user's reference screenshots.

**Scope:** Only the dashboard page and its script, plus their tests and docs. The API, server, security headers and spec guarantees stay unchanged. The run list, run detail, events and report endpoints already serve everything the board needs.

**Expected behaviour:**

1. **Board:** seven columns in state order. Each column maps to one run state:

   | Column | Run state | Subtitle |
   |---|---|---|
   | Planning | `planning` | Planner is writing the plan |
   | Plan approval | `awaiting_plan_approval` | Waiting for a human to approve the plan |
   | Building | `building` | Coder and reviewer working through tasks |
   | Needs you | `awaiting_human` | Blocked on a human decision |
   | Shipping | `shipping` | Pushing the branch and opening the PR |
   | Done | `done` | Pull request opened |
   | Failed | `failed` | Run stopped |

   Each column header has a coloured status icon, the column name, a count and the subtitle. Empty columns stay visible. Columns scroll sideways on narrow screens.
2. **Cards:** each card shows:
   - the run id
   - the request text as the title, cut off after 3 lines
   - a task progress bar (`3 / 6 · 50%`)
   - chips for call count and the PR link (when there is one)
   - the last update as a relative time
   - the reason, on waiting and failed runs

   Cards are sorted newest-updated first within a column.
3. **Needs you stands out:** the column has an accent colour. Its cards show the `software-factory approve <id>` and `reject <id>` commands, each with a copy button.
4. **Filter bar:** "Filter by keyword" at the top. It filters cards by id, request, state or reason as you type, and column counts show matches.
5. **Summary strip** in the header: total runs, runs needing you, first-pass rate and total cost, taken from `/api/report`.
6. **Detail panel**, which slides in from the right when you click a card or press Enter on it:
   - **Header:** the request as the title, the run id, a state pill and a close (×) button.
   - **Main area:** the full request and reason, decision commands with copy buttons (when waiting), the task list (status icon, id, attempts) with a progress bar, and the event timeline. The timeline is vertical, with an icon per event type, relative times (exact time on hover) and a pass/fail mark for gates.
   - **Sidebar:** state, change name, branch → base branch, planner, created and updated times, calls, reported cost and the PR link.
   - **Closing:** Esc, the × button, or clicking outside the panel. The open run is kept in the URL fragment (`#token=…&run=<id>`), so a refresh keeps the panel open.
7. **Live updates:** polling stays at 3 s. An open panel refreshes in place, without losing scroll position or filter.
8. **Look:** a dark theme by default, plus a light theme that follows the system setting. Status colours are used consistently. The layout uses system fonts, inline SVG icons, rounded cards and hover states. No custom web font is bundled (confirmed with the user).
9. **Accessibility:** cards can be reached with the keyboard, the panel moves focus to itself and keeps it there while open, status is never shown by colour alone, and the page announces when content updates.

**Non-goals:**
- No actions from the UI: no approve or reject buttons, no comment box, no starting runs.
- No drag-and-drop between columns.
- No plan, diff or evidence content.
- No cost per card.
- No new API endpoints and no new dependencies.

**Constraints kept:**
- The page loads nothing from another origin.
- It uses no inline scripts or handlers.
- The token is read only from the URL fragment.
- The CSP is unchanged.
- The page contains no form and no control that sends a non-GET request.

**Assumptions:** columns map 1:1 to run states. Tests check the served HTML and JS and the pure helper logic, and the visual layout is checked by hand. A run's title is its request text, falling back to the change name or the run id.
