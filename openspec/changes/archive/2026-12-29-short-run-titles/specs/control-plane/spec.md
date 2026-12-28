# Spec Delta

## MODIFIED Requirements

### Requirement: Run list API
`GET /api/runs` SHALL return a JSON array with one entry per run in the repository's run store, oldest first, each with the run id, state, reason when present, the state the run resumes to when present, title when present, request text, tasks done and total, calls used, pull request URL when present, created and updated times, the time it was finished when it is finished, whether the run waits for a person, and whether a live process is currently driving the run.

#### Scenario: Runs listed
- **GIVEN** a repository with two runs, one `done` with a pull request URL and one `awaiting_human` with a reason and resume state `building`
- **WHEN** an authorised client requests `GET /api/runs`
- **THEN** the response is a JSON array of two entries in creation order whose ids, states, reasons, resume state, pull request URL and task counts match the runs' `run.json` files, only the `awaiting_human` entry is marked as waiting for a person, and neither is marked as driven

#### Scenario: Driven run
- **GIVEN** a run whose driver lock is held by a live process
- **WHEN** an authorised client requests `GET /api/runs`
- **THEN** that run's entry is marked as driven

#### Scenario: No runs
- **WHEN** an authorised client requests `GET /api/runs` in a repository that has no runs
- **THEN** the response is an empty JSON array with status 200

#### Scenario: Finished time listed
- **GIVEN** a finished run, a run whose finish was interrupted, and an unfinished done run
- **WHEN** an authorised client requests `GET /api/runs`
- **THEN** only the finished run's entry has a finished time

#### Scenario: Title listed
- **GIVEN** a run with a title and a run without one
- **WHEN** an authorised client requests `GET /api/runs`
- **THEN** the first run's entry has its `title` and its full request, and the other entry has no `title`

### Requirement: Run cards
Each card SHALL show:
- the run id
- a title, which is the run's approved title, falling back to the request text, and to the run id when there is no request text either
- the tasks done and total, as a progress bar and as text with a percentage
- the number of calls used
- the last update as a relative time
- the reason, when present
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

### Requirement: Keyword filter
The dashboard SHALL provide a "Filter by keyword" input. It SHALL show only the cards whose run id, title, request text, state or reason contains the typed text, ignoring case. Column counts SHALL reflect the filtered cards. The filter SHALL be kept across periodic refreshes.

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

## ADDED Requirements

### Requirement: Approved title in the detail panel
The heading of the detail panel SHALL be the run's approved title, as plain text and never as markup, and SHALL fall back as the card's title does. The panel SHALL show the full request whether or not the run has a title.

#### Scenario: Heading with a title
- **GIVEN** a run titled `Add a slugify helper` with a request of 500 characters
- **WHEN** its detail panel is opened
- **THEN** the heading is `Add a slugify helper` and the Request section shows the whole request

#### Scenario: Heading without a title
- **GIVEN** a run without a title whose request is `Add login page`
- **WHEN** its detail panel is opened
- **THEN** the heading and the Request section both show `Add login page`

#### Scenario: Markup in the heading
- **GIVEN** a run titled `Add <img src=x onerror=alert(1)> support`
- **WHEN** its detail panel is opened
- **THEN** the heading shows the title as typed, and the panel has no image made from it
