# Focus the run detail panel on the current work item

## Why

The control plane's run detail panel lists every trace event since the run started, so what is happening now is buried under finished work. Work items appear only as an id with a status, which does not say what they are. A person who opens a request should see at a glance what each work item is, where it stands, and what is happening on the current one.

## What Changes

- Each work item in the panel shows its id, a short description, its status and its number of attempts, and is colour coded by status.
- The event list shows only the current work item's events, newest first. When the item is done, the next item's events replace them.
- When a run stops on an item, that item's events stay visible for the decision. When no item is current, only the present stage's events are shown. A done run shows no events.
- The factory stores each work item's description with the run, taken from the plan and refreshed when the plan is approved.
- The Reason section is hidden when the run has no reason.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `control-plane`: the detail panel's work items and events.
- `run-lifecycle`: work item descriptions are kept in the run's state.

## Impact

- Code: `src/schemas/run.ts`, `src/run/store.ts`, `src/orchestrator/drive.ts`, `src/verify/approval.ts`, `src/control-plane/board.ts`, `src/control-plane/page.ts`.
- Docs: `docs/control-plane.md`.
- Data: `run.json` task records gain an optional `description`. Existing files stay valid and need no migration.
- No new endpoint, dependency or configuration. The trace and `software-factory report <run>` are unchanged.

## Requirements Brief

Confirmed by the user on 2026-12-24.

**Type:** improvement to the run detail panel in the control plane.

**Problem:** the panel lists every event since the run started, so current activity is buried. Work items show only an id.

**Outcome:** on opening a request, a person sees what each work item is, where it stands, and what is happening on the current one.

**Work items**
- Each shows its id, a short description, its status and its number of attempts. Long descriptions are cut to two lines and can be expanded.
- Each is colour coded, and the status is always written out too: pending grey; in progress orange; needs you yellow, with a warning icon and tinted background; done green; failed or abandoned red.

**Events**
- Only the current item's events are shown, newest first, including its earlier attempts.
- When an item is done its events disappear and the next item's take over.
- If a run stops on an item, that item's events stay visible.
- When no item is active (planning, shipping, pull request follow-up), only that stage's events are shown.
- A finished run shows no events.

**Cleanup:** the Reason section is hidden when there is no reason.

**Not changing**
- The full event history is still saved, and `software-factory report <run>` still shows a run's timeline.
- The board, approve and reject behaviour, sidebar and security rules stay the same.
- The panel offers no way to view the full history or a completed item's events.

**Done when:** opening a building run shows every item with its description, status colour and attempts, plus events for the current item only, and the panel moves to the next item at the next 3-second refresh without being reopened.
