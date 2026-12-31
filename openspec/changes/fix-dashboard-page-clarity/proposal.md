## Title

Make the dashboard clearer and easier to read

## Why

A run has no title until its plan is approved, so its card shows the whole request, sometimes thousands of characters. The reject dialog does not say that rejecting is final, and the message that a refresh failed disappears when the person filters or copies, while the board is still out of date. Columns also differ in width and resize as runs move, which makes the board look jumbled.

## What Changes

- A card's title is cut to three lines. The full request stays in the detail panel and in search.
- The reject dialog says that rejecting is final, and its confirm button reads "Reject run".
- A failed refresh of the run list shows a separate warning, with the time of the last successful refresh, until a refresh succeeds.
- All seven columns have the same width, with or without cards. This replaces the narrow empty columns.

## Requirements Brief

**Type:** fixes and one improvement to the dashboard page. **Outcome:** cards stay readable before a plan is approved, nobody rejects a run without knowing it is final, a stale board keeps saying so, and columns keep one steady width.

**Behaviour**

1. Card title: at most three lines, as the stop reason is, including one long unbroken string, at widths of 1366 and 390 pixels. The full request stays in the detail panel and in search. Titles that fit look as they do now.
2. Reject dialog: it says that rejecting marks the run as failed, that it cannot be reopened and that its branch stays unchanged. Its confirm button reads "Reject run". The required name and the optional reason stay. The approve and finish dialogs keep their text and their "Confirm" button.
3. Stale data warning: a failed refresh of the run list shows a warning on its own line between the header and the board, with the error and the local date and time of the last successful refresh. Filtering, copying and further failures do not remove it; the next successful refresh does. An identical repeated failure is not announced again.
4. Column width: all seven columns share the window equally, with or without cards, and none is narrower than 15rem. When they do not fit, the board scrolls sideways. Filtering or a run changing state never resizes them. Empty columns keep their full heading and count.

**Constraints:** change only the page the dashboard serves, its tests and the control-plane spec. The dashboard rules stay: local only, the same token handling, decisions made explicitly by a person, and eligibility checked by the server. The tasks are built one after another.

**Not in scope:** the server API, stored run data, the CLI and `docs/`; a retry button; marking the detail panel stale; separate errors for metrics or reports; request timeouts; any other redesign of the dialog or the board; resizable, collapsible or saved column widths; reordering or hiding columns.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `control-plane`: card title length, the reject dialog's text, a lasting refresh warning, and equal column widths in place of narrow empty columns.

## Impact

- Code: `src/control-plane/page.ts`.
- Tests: the dashboard tests in `test/`. Those that hold the narrow empty columns or read the card title's text change with the spec.
- No change to the server, the API, the CLI, dependencies or `docs/`.
