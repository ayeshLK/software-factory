## MODIFIED Requirements

### Requirement: Run cards
Each card SHALL lead with its title, followed by the run id in smaller, muted text, and SHALL show:
- as its title, the approved title, or else the request text, or else the run id
- the tasks done and total, as a progress bar and as text with a percentage
- the number of calls used
- the last update as a relative time
- the reason, when present, cut to three lines (the detail panel shows it in full)
- a pull request link, but only when the URL uses `http` or `https`

#### Scenario: Progress text
- **GIVEN** a run with 3 of 6 tasks done
- **WHEN** its card is rendered
- **THEN** the card's progress text is `3 / 6 · 50%`

#### Scenario: No tasks yet
- **GIVEN** a run with 0 tasks
- **WHEN** its card is rendered
- **THEN** the card's progress text reports 0 tasks and does not divide by zero

#### Scenario: Approved title on the card
- **GIVEN** a run titled `Add a slugify helper` with a longer request
- **WHEN** its card is rendered
- **THEN** the card's title is `Add a slugify helper` and the card does not show the request

#### Scenario: Card without an approved title
- **GIVEN** a run without a title whose request is `Add login page`
- **WHEN** its card is rendered
- **THEN** the card's title is `Add login page`

#### Scenario: Title fallback
- **GIVEN** a run without a title whose request text is empty
- **WHEN** its card title is computed
- **THEN** the title is the run id

#### Scenario: Markup in a card title
- **GIVEN** a run titled `Add <img src=x onerror=alert(1)> support`
- **WHEN** its card is rendered
- **THEN** the title appears as typed, and the card has no image made from it

#### Scenario: Unsafe pull request URL
- **GIVEN** a run whose pull request URL is `javascript:alert(1)`
- **WHEN** its card is rendered
- **THEN** the card has no pull request link

#### Scenario: Relative time
- **GIVEN** a run updated 5 minutes before the current time
- **WHEN** its relative update time is computed
- **THEN** the text is `5 min ago`

#### Scenario: Title before run id
- **GIVEN** a run `run-1` titled `Add a slugify helper`
- **WHEN** its card is rendered
- **THEN** the title is the first text on the card, `run-1` is the next, and the run id has the smaller, muted text style

#### Scenario: Long reason
- **GIVEN** a run whose reason is 1,000 characters long
- **WHEN** its card is rendered and its detail panel is opened
- **THEN** the styles limit the card's reason to three lines, and the panel shows the whole reason without that limit

## ADDED Requirements

### Requirement: Narrow empty columns
A column that shows no cards, including one emptied by the filter, SHALL be at most 7rem wide, with its name, subtitle and count wrapped as needed and none of them hidden. A column that shows cards SHALL be at least 18rem wide.

#### Scenario: Empty columns marked
- **GIVEN** a board whose only run is in `building`
- **WHEN** the board is rendered
- **THEN** the other six columns are marked as empty and the Building column is not

#### Scenario: Empty mark follows the filter
- **GIVEN** a board whose only run is in `building`
- **WHEN** the filter text matches no run, and is then cleared
- **THEN** the Building column is marked as empty while nothing matches, and is not marked once the filter is cleared

#### Scenario: Column widths
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles limit a column marked as empty to at most 7rem, give other columns a minimum width of 18rem, and hide no part of an empty column's heading

### Requirement: Compact commands on cards
The commands on cards SHALL be laid out compactly, in smaller text than the rest of the card, and SHALL wrap when they do not fit. No command SHALL be shortened or hidden, and each SHALL keep its copy button.

#### Scenario: Whole commands on the card
- **GIVEN** a run in `awaiting_human` with a run id of 60 characters
- **WHEN** its card is rendered
- **THEN** the card shows both commands with the whole run id, each with its own copy button that copies the whole command

#### Scenario: Compact command styles
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles give commands on cards a smaller text size than the card's, let them wrap, and do not clip, truncate or hide them

### Requirement: Card state
A card SHALL show its run's state once, as a text label together with a coloured edge, using the first of these that applies:
- Finished, when the run is finished
- Running, when the run is being driven
- Waiting, when the run is in `awaiting_human` or `awaiting_plan_approval`
- Failed, when the run is in `failed`

A card to which none applies SHALL have neither the label nor the edge.

#### Scenario: State of a card
- **GIVEN** runs that are not driven or finished, in `awaiting_human`, `awaiting_plan_approval` and `failed`, and a driven run in `building`
- **WHEN** their cards are rendered
- **THEN** they are labelled `Waiting`, `Waiting`, `Failed` and `Running…`, and each is marked for the matching edge

#### Scenario: Priority of states
- **GIVEN** a driven run in `awaiting_human`, a driven run in `failed`, and a finished run in `failed`
- **WHEN** their cards are rendered
- **THEN** the first two are labelled `Running…` only, and the third is labelled `Finished` only

#### Scenario: No state to show
- **GIVEN** runs in `planning`, `building`, `shipping` and `done` that are neither driven nor finished
- **WHEN** their cards are rendered
- **THEN** none has a state label or is marked for an edge

#### Scenario: State label shown once
- **GIVEN** a driven run and a finished run
- **WHEN** their cards are rendered
- **THEN** the text `Running…` appears once on the first card and `Finished` appears once on the second

### Requirement: Card state edge
Running, waiting and failed cards SHALL have edges of different colours, defined for the dark and the light theme. The edge of a finished card SHALL be grey. An edge SHALL keep its colour while the card is hovered or holds keyboard focus.

#### Scenario: Edge colours
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles give running, waiting and failed cards edges in three different colours, each defined for both themes, give finished cards an edge in the theme's muted colour, and keep these edges on hover and focus

### Requirement: Page layout
The page header SHALL hold the title, the four summary figures and the filter in one row on wide windows, and SHALL wrap them on narrow ones. The board SHALL fill the window height that the header and the status line leave, and SHALL scroll within itself.

#### Scenario: Header row
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** the page header contains the title, the four summary figures and the filter, and its styles lay them out as a row that wraps

#### Scenario: Board height
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles make the page as tall as the window and the board take the remaining height with its own scrolling, and no style sets the board's height to `65vh`
