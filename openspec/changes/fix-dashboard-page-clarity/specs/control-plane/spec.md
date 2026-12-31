## MODIFIED Requirements

### Requirement: Run cards
Each card SHALL lead with its title, followed by the run id in smaller, muted text, and SHALL show:
- as its title, the approved title, or else the request text, or else the run id, cut to three lines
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

#### Scenario: Long request as the title
- **GIVEN** a run without a title whose request is 3,000 characters long and ends in `needle`
- **WHEN** its card is rendered, the filter text is `needle`, and its detail panel is opened
- **THEN** the styles limit the card's title to three lines at every window width, the run is still shown, and the panel's Request section shows the whole request without that limit

#### Scenario: Unbroken title
- **GIVEN** a run without a title whose request is one string of 500 characters without spaces
- **WHEN** its card is rendered
- **THEN** the styles let the title break anywhere and limit it to three lines, so that it neither widens the card nor runs out of it

### Requirement: Page layout
The page header SHALL hold the title, the four summary figures and the filter in one row on wide windows, and SHALL wrap them on narrow ones. The board SHALL fill the window height that the header, the status line and the refresh warning, when there is one, leave, and SHALL scroll within itself.

#### Scenario: Header row
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** the page header contains the title, the four summary figures and the filter, and its styles lay them out as a row that wraps

#### Scenario: Board height
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles make the page as tall as the window and the board take the remaining height with its own scrolling, and no style sets the board's height to `65vh`

## ADDED Requirements

### Requirement: Rejection is final
The Reject dialog SHALL say that rejecting marks the run as failed, that the run cannot be reopened and that its branch stays unchanged. Its confirm button SHALL read `Reject run`. The Approve and Finish dialogs SHALL keep their own text and a confirm button that reads `Confirm`.

#### Scenario: Reject dialog text
- **WHEN** the Reject dialog is opened
- **THEN** it shows `Rejecting marks the run as failed. It cannot be reopened. Its branch stays unchanged.`, its confirm button reads `Reject run`, and the name and optional reason fields are shown

#### Scenario: Other dialogs unchanged
- **GIVEN** the Reject dialog was opened and cancelled
- **WHEN** the Approve dialog is opened, and then the Finish dialog
- **THEN** both confirm buttons read `Confirm`, neither dialog shows the text about rejecting or the reason field, the Approve dialog shows no explanation, and the Finish dialog shows its own explanation

### Requirement: Refresh warning
When a refresh of the run list fails, the dashboard SHALL show a warning between the page header and the board, apart from the status line, with the error and the local date and time of the last successful refresh. The warning SHALL stay until a refresh of the run list succeeds or the token changes. A failure of the report request alone SHALL NOT show it.

#### Scenario: Failed refresh
- **GIVEN** a board whose run list was loaded
- **WHEN** the next refresh of the run list fails with the message `Server gone.`
- **THEN** the warning shows `Server gone.` and the local date and time of the last successful refresh, and the board still shows its cards

#### Scenario: Filtering and copying keep the warning
- **GIVEN** a shown refresh warning
- **WHEN** the person types in the filter and then copies a command
- **THEN** the status line shows the result count and then the copy message, and the warning is unchanged

#### Scenario: Repeated failure
- **GIVEN** a shown refresh warning
- **WHEN** the next refresh fails with the same message
- **THEN** the warning keeps the same text and time, and is not written again, so that it is not announced again

#### Scenario: Successful refresh clears the warning
- **GIVEN** a shown refresh warning
- **WHEN** a later refresh of the run list succeeds
- **THEN** the warning is empty, and a failure after that shows the time of this later refresh

#### Scenario: Report failure alone
- **WHEN** the run list request succeeds and the report request fails
- **THEN** no refresh warning is shown

#### Scenario: Token change clears the warning
- **GIVEN** a shown refresh warning
- **WHEN** the token in the address changes
- **THEN** the warning is cleared, and if the first refresh with the new token fails, the warning says that no refresh has succeeded yet

### Requirement: Runs not loaded yet
Until a refresh of the run list has succeeded, the dashboard SHALL NOT say that there are no runs. When the first refresh fails, the refresh warning SHALL say that no refresh has succeeded yet, and the status line SHALL no longer say that runs are loading.

#### Scenario: First refresh fails
- **WHEN** the first refresh of the run list fails and the person then types in the filter
- **THEN** the warning shows the error and says that no refresh has succeeded yet, and the status line shows neither `Loading runs…` nor `No runs yet.`

#### Scenario: No runs
- **WHEN** the first refresh succeeds with an empty run list
- **THEN** the status line shows `No runs yet.` and no refresh warning is shown

### Requirement: Equal column widths
All seven columns SHALL have the same width, whether or not they show cards, and SHALL share the board's width equally. No column SHALL be narrower than 15rem; when the columns do not fit, the board SHALL scroll sideways. Every column SHALL show its whole name, subtitle and count.

#### Scenario: One width for every column
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles give every column the same width rules, with a minimum of 15rem and an equal share of the spare width, let the board scroll sideways, and hide no part of a column's heading

#### Scenario: Width does not follow the cards
- **GIVEN** a board whose only run is in `building`
- **WHEN** the board is rendered, the filter text then matches no run, and the filter is cleared
- **THEN** no column is ever marked as empty or styled differently for having no cards, and the counts follow the filter

## REMOVED Requirements

### Requirement: Narrow empty columns
**Reason**: Mixed column widths that change as runs move or the filter is typed make the board look jumbled. Equal column widths replace them.
**Migration**: None; this is presentation only. See the requirement "Equal column widths".
