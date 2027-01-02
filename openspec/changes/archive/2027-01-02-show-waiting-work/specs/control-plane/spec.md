## ADDED Requirements

### Requirement: Waiting work counts
The page header SHALL show three counts over all runs, whatever the filter says:
- Plan approval: every run in `awaiting_plan_approval`, driven or not
- Needs you: every run in `awaiting_human`, driven or not, including runs that wait for ship approval
- Failed: every run in `failed`, including finished runs

A count SHALL be `n/a` until a run list has loaded, and SHALL NOT wait for the report.

#### Scenario: One stopped plan
- **GIVEN** a repository whose only run is in `awaiting_plan_approval` and is not driven
- **WHEN** the run list has loaded
- **THEN** the header shows Plan approval with 1, Needs you with 0 and Failed with 0

#### Scenario: What each count includes
- **GIVEN** a driven and an undriven run in `awaiting_plan_approval`, three runs in `awaiting_human` of which one waits for ship approval and one is driven, a finished and an unfinished run in `failed`, and a run in `building`
- **WHEN** the run list has loaded
- **THEN** the counts are 2 for Plan approval, 3 for Needs you and 2 for Failed

#### Scenario: Counts ignore the filter
- **GIVEN** a board with one run in each of `awaiting_plan_approval`, `awaiting_human` and `failed`
- **WHEN** the filter text matches none of them
- **THEN** each of the three columns shows a count of 0 and each of the three header counts is still 1

#### Scenario: Counts before and without the report
- **GIVEN** a run list with one run in `awaiting_human`, and a report request that is never answered
- **WHEN** the page has started but the run list has not loaded, and then the run list loads
- **THEN** the three counts are first `n/a`, and then Needs you shows 1 while the report is still unanswered

#### Scenario: Counts after a token change
- **GIVEN** a loaded board whose Needs you count is 1
- **WHEN** the token in the address changes and no run list has loaded with the new token
- **THEN** the three counts are `n/a`

### Requirement: Waiting work shortcuts
Each of the three counts SHALL be part of a button with the column's name, in the order Plan approval, Needs you and Failed. Activating one, by mouse, touch or keyboard, SHALL scroll the board to the column of that name and move focus to the column's heading, also when the count is 0. It SHALL NOT change the filter.

#### Scenario: Shortcut leads to its column
- **GIVEN** a loaded board without a filter
- **WHEN** each of the three shortcuts is activated in turn
- **THEN** each time the column of that name is scrolled into view and its heading has the focus

#### Scenario: Shortcut with a count of 0
- **GIVEN** a loaded board with no failed run
- **WHEN** the Failed shortcut is activated
- **THEN** the Failed column is scrolled into view, its heading has the focus, and the column shows no message about the filter

#### Scenario: Shortcuts work from the keyboard
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** each shortcut is a `button` element with `type="button"`, and each of the three column headings can receive focus from the script without being a stop in the tab order

### Requirement: Chosen column hidden by the filter
When a shortcut is activated and the filter hides every run of its column, that column SHALL say below its heading how many runs are hidden, with a Clear filter button that clears the filter and focuses the heading. The message SHALL last until the filter text changes, another shortcut is activated, or the filter no longer hides every run of the column. The dashboard SHALL NOT clear the filter unless the person asks for it.

#### Scenario: Hidden column says so
- **GIVEN** two runs in `awaiting_human` and a filter that matches neither
- **WHEN** the Needs you shortcut is activated
- **THEN** the Needs you column shows `Runs hidden by the filter: 2.` and a Clear filter button, no other column shows such a message, its heading has the focus, and the filter text is unchanged

#### Scenario: Clearing from the column
- **GIVEN** the Needs you column shows the message about hidden runs
- **WHEN** its Clear filter button is activated
- **THEN** the filter is empty, the column shows its runs and no message, and its heading has the focus

#### Scenario: Message kept across a refresh
- **GIVEN** the Needs you column shows the message about hidden runs and its Clear filter button has the focus
- **WHEN** a periodic refresh brings the same runs
- **THEN** the message, the focus on its button and the filter text are unchanged

#### Scenario: Message goes away
- **GIVEN** the Needs you column shows the message about hidden runs
- **WHEN** the filter text changes to another text that hides the same runs, or the Failed shortcut is activated, or a refresh brings a run in that column which the filter matches
- **THEN** in each case the Needs you column no longer shows the message

#### Scenario: Chosen column still shows a run
- **GIVEN** two runs in `awaiting_human` and a filter that matches one of them
- **WHEN** the Needs you shortcut is activated
- **THEN** the column shows that run and no message, and the filter text is unchanged

### Requirement: Filter result
While a filter is set, the status line SHALL show how many runs are shown out of all runs. When the filter matches none of the runs, the status line SHALL also say so, and a Clear filter button SHALL be shown beside the filter, which clears it and moves focus to the filter input. Text of only spaces SHALL count as no filter.

#### Scenario: Shown out of all
- **GIVEN** a loaded board of three runs
- **WHEN** the filter matches one of them, and is then emptied
- **THEN** the status line shows `Showing 1 of 3 runs.` and then `3 runs shown.`, and the header's number of runs is 3 both times

#### Scenario: Empty result offers to clear
- **GIVEN** a loaded board of three runs
- **WHEN** the filter matches none of them, and the Clear filter button beside the filter is then activated
- **THEN** the status line first shows `No runs match the filter. Showing 0 of 3 runs.`, and afterwards the filter is empty, all three runs are shown, the filter input has the focus and the button is hidden

#### Scenario: No clear button without an empty result
- **WHEN** the filter is empty, or matches at least one run, or there are no runs at all
- **THEN** the Clear filter button beside the filter is hidden

### Requirement: Plan approval in the detail panel
The detail panel of a run in `awaiting_plan_approval` SHALL show, directly after the run id and state:
- when the run is not being driven, the card's note and `resume` command with its copy button
- when it is being driven, that the approval is answered in the terminal that runs it, and no command
- while that is not known, neither

It SHALL follow the driving status on each refresh, and SHALL offer no approval of a plan in the browser.

#### Scenario: Panel of a stopped plan
- **GIVEN** a run `run-2` in `awaiting_plan_approval` that is not being driven
- **WHEN** its detail panel is opened from its card, or by loading the page with `run=run-2` in the fragment
- **THEN** once the run list has loaded, the panel shows `Answer the plan approval in a terminal.` and `software-factory resume run-2` before the Request section, with a button that copies that command, and no Approve button

#### Scenario: Panel of a driven plan
- **GIVEN** a run in `awaiting_plan_approval` that is being driven
- **WHEN** its detail panel is opened
- **THEN** the panel shows `Answer the plan approval in the terminal that runs it.` before the Request section, and no `software-factory resume` command

#### Scenario: Plan becomes driven while the panel is open
- **GIVEN** an open detail panel that shows the `resume` command of a stopped plan
- **WHEN** a refresh finds that the run is being driven
- **THEN** the panel shows the text for a driven plan and no command

#### Scenario: Driving status not known
- **GIVEN** a run in `awaiting_plan_approval` whose panel is opened by the address
- **WHEN** the run's detail has loaded and the run list has not
- **THEN** the panel shows neither the `resume` command nor either text about where to answer

#### Scenario: No plan guidance in other states
- **GIVEN** a run in `building`
- **WHEN** its detail panel is opened
- **THEN** the panel shows no `resume` command and no text about a plan approval

### Requirement: Ship approval in the detail panel
The detail panel of a run that waits for ship approval, which is a run in `awaiting_human` whose resume state is `shipping`, SHALL say next to its decision commands that ship approval is decided with the terminal commands, whether or not the run is being driven. It SHALL NOT say so for any other run.

#### Scenario: Ship approval explained
- **GIVEN** a run `run-1` in `awaiting_human` with resume state `shipping`, once driven and once not
- **WHEN** its detail panel is opened
- **THEN** both times the panel shows `Ship approval is decided with these terminal commands.` with `software-factory approve run-1` and `software-factory reject run-1`, and no Approve or Reject button

#### Scenario: Other decisions
- **GIVEN** a run in `awaiting_human` with resume state `building`
- **WHEN** its detail panel is opened
- **THEN** the panel shows the decision commands and does not mention ship approval

## MODIFIED Requirements

### Requirement: Keyword filter
The dashboard SHALL provide a "Filter by keyword" input. It SHALL show only the cards whose run id, title, request text, state, column name or reason contains the typed text, ignoring case. Column counts SHALL reflect the filtered cards. The filter SHALL be kept across periodic refreshes.

#### Scenario: Filter matches request text
- **GIVEN** runs whose requests are "Add login page" and "Fix CI"
- **WHEN** the filter text is `login`
- **THEN** only the "Add login page" run is shown and its column count is 1

#### Scenario: Filter matches the title
- **GIVEN** a run titled `Add a slugify helper` whose request is `See notes/21.md`
- **WHEN** the filter text is `SLUGIFY`, and then `notes/21`
- **THEN** the run is shown both times

#### Scenario: Empty filter
- **WHEN** the filter text is empty or only spaces
- **THEN** every run is shown

#### Scenario: Filter matches the column name
- **GIVEN** a run in `awaiting_human`, a run in `awaiting_plan_approval` and a run in `building`, whose other fields hold none of the filter texts
- **WHEN** the filter text is `Needs you`, `NEEDS YOU`, `awaiting_human` and then `Plan approval`
- **THEN** the first three each show only the `awaiting_human` run, and the last shows only the `awaiting_plan_approval` run

### Requirement: Summary strip
The dashboard SHALL show a summary strip with:
- the number of runs, whatever the filter says
- the overall first-pass rate
- the total reported cost

The figures SHALL come from `/api/runs` and `/api/report`. A figure with no data SHALL be shown as `n/a`, not as 0%. The strip SHALL have no single figure for runs that wait for a person; the waiting work counts show them.

#### Scenario: No finished work
- **GIVEN** a report in which every role has zero units
- **WHEN** the summary strip is computed
- **THEN** the first-pass rate is shown as `n/a`

#### Scenario: No single waiting figure
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** the page shows the labels Runs, First-pass rate and Total reported cost, and does not contain `Waiting for a person`

### Requirement: Run detail panel
Activating a card, with a click or with Enter or Space while it has keyboard focus, SHALL open a detail panel for that run. The panel SHALL be built from `GET /api/runs/<run>` and its events, and SHALL show:
- the title, run id and state
- the full request, and the reason when there is one
- the decision commands when the run is waiting
- the run's work items, with progress, or `No tasks yet`
- the events of the current work item or stage, with type, time, task, gate and failure

#### Scenario: Panel content
- **GIVEN** a run with two tasks, the second in progress, and trace events for both, one of the second task's being a failed gate
- **WHEN** its detail panel is opened
- **THEN** the panel lists both tasks with their status and attempts, lists only the second task's events with the failed gate marked as failed, and shows the reported cost as the sum of `costUsd` over all of the run's events

#### Scenario: No reason
- **GIVEN** a run without a reason
- **WHEN** its detail panel is opened
- **THEN** the panel has no Reason section

#### Scenario: Run disappears
- **GIVEN** an open detail panel
- **WHEN** a refresh finds that the run's detail request answers 404
- **THEN** the panel shows that the run could not be loaded, and the board keeps working

#### Scenario: Panel of a run with no tasks
- **GIVEN** a run without tasks, and a run with two tasks of which none is done
- **WHEN** the detail panel of each is opened
- **THEN** the first panel's Tasks section shows `No tasks yet`, no progress bar and no `0 / 0`, and the second shows `0 / 2 · 0%` and not `No tasks yet`

### Requirement: Page layout
The page header SHALL hold the title, the three summary figures, the three waiting work shortcuts and the filter in one row on wide windows, and SHALL wrap them on narrow ones. The board SHALL fill the window height that the header, the status line and the refresh warning, when there is one, leave, and SHALL scroll within itself.

#### Scenario: Header row
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** the page header contains the title, the three summary figures, the three shortcuts and the filter, and its styles lay them out as a row that wraps

#### Scenario: Board height
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles make the page as tall as the window and the board take the remaining height with its own scrolling, and no style sets the board's height to `65vh`
