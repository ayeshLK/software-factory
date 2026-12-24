# Design

## Context

`fillDetails` in `src/control-plane/page.ts` renders every trace event, oldest first, and tasks as `id · status · attempts`. `TaskRecordSchema` holds only `id`, `dependsOn`, `status` and `attempts`. Descriptions exist only in the plan's `tasks.md`, which the control plane must never serve. The factory builds one work item at a time, so a run has at most one in progress. An item whose retries ran out stays `in_progress` in `run.json`.

## Goals / Non-Goals

**Goals:** make the panel answer "what are the items, where do they stand, what is happening now".

**Non-Goals:** a full-history view or completed-item events in the panel; changes to the board, sidebar, decisions, API routes or trace.

## Decisions

### D1. Descriptions live in run state
`TaskRecordSchema` gains `description: z.string().optional()`. `RunStore.setTasks` accepts it as an optional field and stores it. `drive.ts` passes each plan task's `description`, from which `parseTasks` already strips the trailing markers. `approvePlan` refreshes descriptions by task id from the plan it parses, in the same save that records the approval, because a person may edit the plan at the gate. It changes nothing else in the task records.

Alternative: read `tasks.md` in the server. Rejected: it breaks the Metadata only requirement and fails once a worktree is gone. That requirement is unchanged, because a description is run state, like the request text already stored there. Trace events still carry no descriptions.

### D2. Filter in the browser, as pure logic in `boardLogic`
The events endpoint stays complete, since the sidebar's cost needs every event. These functions are added to the `boardLogic` string in `src/control-plane/board.ts`, where tests evaluate them with `runInNewContext`:

- `currentItem(run, events)` returns the current task record or `null`. It is the `in_progress` task. Otherwise, only for `awaiting_human` and `failed`, it is the task named by the latest `stopped` or `escalated` event, if that task is not done. A `done` run has none.
- `itemStatus(task, run, events)` returns `{ key, label, icon }`, where `icon` is SVG path data. Keys and labels: `pending` Pending, `in_progress` In progress, `needs_you` Needs you, `done` Done, `failed` Failed, `abandoned` Abandoned. `needs_you` reuses the warning icon of the Needs you column.
- `visibleEvents(run, events)` returns a new array, newest first by `seq`, and does not mutate its input. With a current item: the events whose `taskId` is that item. Without one: the events whose `taskId` is not in `run.tasks`, and which come after the last `task.done` event and from the last `follow-up.start` event on, whichever is later. The `follow-up.start` event itself is included. For a `done` run: an empty array.

`run` is the body of `GET /api/runs/<run>` and `events` the body of its `/events`.

### D3. Rendering
Each item row carries `data-status="<key>"`, which selects its colour, and shows the icon, id, description, status label and attempts. The dark and light themes each define a new `--progress` variable, a clear orange, for in-progress items. Needs you uses the existing `--attention` and `--warning-bg`, done uses `--success`, failed and abandoned use `--failure`, and pending uses `--muted`. Text keeps a contrast of at least 4.5:1 on its background.

Descriptions are clamped to two lines with CSS. The toggle is a `type="button"` with `aria-expanded` and an `aria-label` that does not change between states, so the existing focus restoration by label keeps working. It is shown only when the text is cut or expanded. Expanded ids are kept in memory and cleared when another run is opened.

All text goes through `textContent`, as today. The Events heading names the current item, for example `Events · 1.2`.

## Risks / Trade-offs

- A completed item's events are no longer reachable in the panel. The user accepted this; `software-factory report <run>` and `events.jsonl` keep them.
- Between two items there may briefly be no events. The panel then says there are none yet.

## Risk

low: display changes in a local dashboard, plus one optional field in run state that old files may omit. No endpoint, permission, trace or gate changes.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license: `npm run license:check`
- deps: `npm run deps:check`
- specs: `openspec validate --specs --strict`

## Assumptions

- "Control-plan" means the control plane, and "individual request view" its run detail panel, as the user's screenshot confirms.
- Descriptions come from the approved plan, including edits made at the plan gate, and are stored with the run.
- Runs planned before this change are not backfilled, so their items show no description.
- "A finished run shows no events" means a `done` run. A `failed` run counts as stopped, so it keeps the events of the item or stage it stopped on.
- An item's events include all of its attempts, even those from before a person approved a retry, although approval resets the attempt count.
- An interrupted run whose item is still recorded as in progress shows it as In progress.
