## Title

Show and find waiting work on the dashboard

## Why

A run that waits unnoticed costs hours. The header's "Waiting for a person" figure leaves out runs that wait for plan approval, so it can read 0 while a plan waits, and nothing leads from the header to the column, which can be far off screen. The detail panel of a waiting plan does not say what to do next, and the filter does not find runs by the column names people see.

## What Changes

- Three header shortcuts, Plan approval, Needs you and Failed, replace the one waiting figure. Each shows its count over all runs, and activating one scrolls to its column and focuses the column's heading.
- When the filter hides every run of the chosen column, the column says so and offers to clear the filter.
- The filter also matches the column name. While it is set, the status line shows how many runs are shown out of all runs, and an empty result offers to clear it.
- The detail panel tells a person how to answer a plan approval, says that a ship approval is decided with the terminal commands, and says "No tasks yet" for a run without tasks.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `control-plane`: header summary and layout, keyword filter, and the detail panel's guidance; new requirements for the shortcuts and for a chosen column that the filter hides.

## Impact

- `src/control-plane/board.ts` and `src/control-plane/page.ts`, the dashboard tests and their DOM stand-ins, and `docs/control-plane.md`.
- No change to the server, the API, the CLI, token handling, eligibility checks or stored data. No new dependency.

## Requirements Brief

Confirmed by the user on 2027-01-02.

**Type:** improvement, page only.

**Outcome:** a person can see every kind of waiting work in the header, reach it in one activation, and know the next step from the run's panel.

**Header shortcuts**
- Three buttons replace "Waiting for a person": Plan approval, Needs you and Failed. The other three figures stay.
- Each count equals its column's count with no filter. Plan approval counts every run in `awaiting_plan_approval`, driven or not. Needs you counts every run in `awaiting_human`, ship approvals included, driven or not. Failed counts every run in `failed`, finished runs included (the user chose this, so that the shortcut always matches its column).
- Counts show `n/a` until the run list has loaded, and do not wait for the report request.
- Activating a shortcut scrolls its column into view and focuses its heading, even at a count of 0.

**Filter**
- It also matches the column name, ignoring case, and still matches the raw state and the other present fields.
- While a filter is set, the status line reads `Showing 1 of 3 runs.` Without one it stays as it is.
- If nothing matches, a Clear filter button appears beside the filter; using it moves focus to the filter input.
- If the filter hides every run in the chosen column, that column says so under its heading with its own Clear filter button; using it returns focus to the heading. The message goes away when the filter text changes, another shortcut is used, or it is no longer true.
- Only the person ever clears the filter.

**Detail panel**
- Plan approval, not driven: the card's note and the `resume` command with its copy button, directly under the title and run id.
- Plan approval, driven: `Answer the plan approval in the terminal that runs it.`, with no command.
- Driving status not known yet: neither text.
- Ship approval: `Ship approval is decided with these terminal commands.` above the existing commands, driven or not.
- No tasks: `No tasks yet` replaces the bar and `0 / 0 · 0%`. Cards keep their text.

**Kept:** the seven columns and their order, the local-only server, the token handling, the server's eligibility checks and the explicit decisions. No new endpoint, and no approval of a plan from the browser.

**Not in this change:** card layout and colours, the rest of the detail panel, notifications, announcing changes to screen readers beyond what the page does now, and how often the page refreshes.
