# control-plane Delta

## MODIFIED Requirements

### Requirement: Run detail panel
Activating a card, with a click or with Enter or Space while it has keyboard focus, SHALL open a detail panel for that run. The panel SHALL be built from `GET /api/runs/<run>` and its events, and SHALL show:
- the title, run id and state
- the full request, and the reason when there is one
- the decision commands when the run is waiting
- the run's work items, with progress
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

## ADDED Requirements

### Requirement: Work item rows
The detail panel SHALL show each work item's id, description, status and number of attempts. A description longer than two lines SHALL be cut to two lines, with a keyboard-operable control that expands and collapses it. An expanded description SHALL stay expanded across periodic refreshes. An item without a description SHALL show its id, status and attempts only.

#### Scenario: Item with a description
- **GIVEN** a run whose task `1.1` has the description `Implement slugify`, is done and took 2 attempts
- **WHEN** its detail panel is opened
- **THEN** the item shows `1.1`, `Implement slugify`, `Done` and `2 attempts`

#### Scenario: Item without a description
- **GIVEN** a run whose tasks have no description
- **WHEN** its detail panel is opened
- **THEN** each item shows its id, status and attempts, and no `undefined` or empty description

#### Scenario: Long description
- **WHEN** the dashboard page and script are requested
- **THEN** the styles limit a collapsed description to two lines, and the script provides a button that reports its state with `aria-expanded`

### Requirement: Work item status
Each work item SHALL show one status as text, an icon and a colour: Pending (grey), In progress (orange), Needs you (yellow, with the warning icon and a tinted background), Done (green), Failed (red) or Abandoned (red). The current item of a run in `awaiting_human` SHALL be shown as Needs you, and that of a `failed` run as Failed. The colours SHALL be defined for the dark and the light theme.

#### Scenario: Status while building
- **GIVEN** a `building` run with a done, an in-progress and a pending task
- **WHEN** the item statuses are computed
- **THEN** they are Done, In progress and Pending

#### Scenario: Run waits on an item
- **GIVEN** a run in `awaiting_human` that stopped on an in-progress task
- **WHEN** the item statuses are computed
- **THEN** that task is Needs you and the other tasks keep their own status

#### Scenario: Run failed on an item
- **GIVEN** a `failed` run that stopped on an in-progress task
- **WHEN** the item statuses are computed
- **THEN** that task is Failed

#### Scenario: Abandoned item
- **GIVEN** a run with an abandoned task
- **WHEN** the item statuses are computed
- **THEN** that task is Abandoned

#### Scenario: Distinct colours
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles give in-progress and needs-you items different colours in both the dark and the light theme, and give needs-you items a tinted background

### Requirement: Events of the current work item
While a run has a current work item, the detail panel SHALL show only that item's events, from all of its attempts, newest first. The current item is the one in progress or, when a run stopped with none in progress, the unfinished item its latest stop or escalation event names. The panel SHALL follow the current item on each refresh without being reopened.

#### Scenario: Only the current item
- **GIVEN** a `building` run with task `1.1` done, task `1.2` in progress on its second attempt, and events for both
- **WHEN** the shown events are computed
- **THEN** they are the events of `1.2` from both attempts, newest first, and none of `1.1`

#### Scenario: Next item takes over
- **GIVEN** the same run after `1.2` is done and `1.3` has started
- **WHEN** the shown events are computed again
- **THEN** they are the events of `1.3` only

#### Scenario: Stopped item keeps its events
- **GIVEN** a run in `awaiting_human` or `failed` that stopped on task `1.2` while it was in progress
- **WHEN** the shown events are computed
- **THEN** they are the events of `1.2`, newest first

#### Scenario: Stopped before a new attempt
- **GIVEN** a `failed` run whose unfinished task `1.2` is pending and whose latest `stopped` event names `1.2`
- **WHEN** the shown events are computed
- **THEN** they are the events of `1.2`, newest first

### Requirement: Events when no work item is current
When a run has no current work item, the detail panel SHALL show only the present stage's events, newest first: those that belong to none of the run's work items and come after the latest completed work item or from the latest follow-up round start on, whichever is later. A `done` run SHALL show no events. When there is nothing to show for a run that is not done, the panel SHALL say so.

#### Scenario: Planning
- **GIVEN** a `planning` run without tasks and with three planning events
- **WHEN** the shown events are computed
- **THEN** they are those three events, newest first

#### Scenario: Shipping
- **GIVEN** a run in `shipping` whose tasks are all done, with a `final-verification` gate event after the last `task.done` event
- **WHEN** the shown events are computed
- **THEN** they include the `final-verification` event and no event of any task or of planning

#### Scenario: Follow-up round
- **GIVEN** a `building` run in a follow-up round whose tasks are all done, with shipping events, then a `follow-up.start` event, then events of the work item `follow-up`
- **WHEN** the shown events are computed
- **THEN** they are the `follow-up.start` event and those after it, newest first

#### Scenario: Done run
- **GIVEN** a `done` run with events
- **WHEN** its detail panel is opened
- **THEN** no events are shown and the panel has no Events section
