# Proposal

## Title

Show short run titles on the control plane

## Why

A run's title on the dashboard is the whole request given to `software-factory run`. Requests run from one line to thousands of characters, and some only point to a file, so a run is hard to pick out on the board and in `status`.

## What Changes

- The planner writes a short title in the plan, with either planner and in every planning mode.
- The plan approval prompt shows the title. The person can edit it in the plan files, and is asked for one when the plan has no usable title.
- The approved title is saved with the run and shown on the dashboard card, the detail panel heading and in `software-factory status`. The full request stays in the detail panel and in `status <run>`.
- The dashboard's keyword filter also searches the title.
- A run without a title looks as it does today.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `planning`: the plan carries an optional title, planners are told to write it, and the plan gate shows it.
- `approval-policy`: the person is asked for a title when the plan has none that can be used, and the approved title is saved.
- `control-plane`: the run list, cards, filter and detail panel heading use the title.
- `run-lifecycle`: `status` shows the title.

## Impact

`src/planning` (new `title.ts`, `format.ts`), `src/schemas/plan.ts`, `src/schemas/run.ts`, `src/prompts/core.ts`, `src/approval` (`channel.ts`, `plan-gate.ts`), `src/verify/approval.ts`, `src/trace/events.ts`, `src/control-plane` (`board.ts`, `page.ts`), `src/cli.ts`, `docs/configuration.md`, `docs/control-plane.md`. No new dependency. Runs stored by earlier versions still load.

## Requirements Brief

Confirmed by the requester on 2026-12-28.

**Type:** feature.

**Outcome:** a person recognises a run on the board and in `status` without reading its whole request.

**Behaviour:**

1. The fixed instructions of both planners, in every mode, ask for a title that names the outcome: it starts with a verb, says what it acts on, has 4 to 8 words and at most 60 characters, in sentence case, with no full stop, file paths or run ids.
2. The factory accepts any title of one line and 1 to 100 characters. The other rules guide the planner and are not checked.
3. The title is a `## Title` section in `proposal.md`. The approval prompt shows it first, and the person edits it like the rest of the plan, in the file, while the prompt waits.
4. A missing, empty, multi-line or too long title never fails the plan, causes a planner retry or gets cut. The prompt says why there is no title. After the person answers `y`, it asks: `Title for this run (up to 100 characters, Enter to skip):`.
5. A typed title that is too long is refused and asked for again. Enter or closed input skips the title, and the run is still approved. There is no question when the plan's title can be used, including one fixed while the prompt waited.
6. A typed title is saved with the run and does not change the plan files.
7. The title is saved when the plan is approved. Until then the run looks as it does today, also in the Plan approval column.
8. The saved title replaces the request on the card, in the detail panel heading and in the `status` list. `status <run>` shows a `title:` line above `request:`. The full request stays in the detail panel and in `status <run>`.
9. The keyword filter searches the title as well as the full request.
10. A run without a title, including every older run, looks exactly as it does today.
11. The title is shown as text: markup is inert on the dashboard, and terminal control characters are removed.

**Out of scope:** titles for older runs, a `--name` option, pull request titles, and editing the title from the dashboard or after approval.
