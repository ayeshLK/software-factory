## Why

When a run stops because a task is stuck, the coder has often already said why it could not pass, for example that a locked test contradicts the reviewer. The factory drops that reply, so the person deciding what to do sees only the reviewer's objection or the failed commands.

## What Changes

- When a plan task, follow-up round or follow-up base merge stops to wait for a person, the reply of the coder's last step is kept as an evidence file. If that step failed, its error is kept instead.
- The stop message and `software-factory status <run>` name the file and show the text, cut to 1,500 characters. A reply is labelled as the coder's own claim, an error as the error of the coder's step.
- The dashboard's run detail panel shows the same. The "Metadata only" rule of the control plane gets one narrow exception for this text.
- The text is stripped of control characters and redacted before it is stored, and never enters the trace or `run.json`.
- Budget stops, failed runs and stops where no coder step ran look as they do today.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `run-lifecycle`: what a stop for a person keeps and shows of the coder's last step.
- `run-trace`: how that text is stored and kept out of the trace.
- `control-plane`: the detail API and panel show it; no other evidence is served.

## Impact

`src/pipeline/loop.ts`, `src/pipeline/judgement.ts`, `src/orchestrator/drive.ts`, `src/run`, `src/schemas/run.ts`, `src/cli.ts`, `src/control-plane` (server, page), `docs/configuration.md`, `docs/control-plane.md`. No new dependency. Runs stored by earlier versions still load.

## Requirements Brief

Confirmed by the requester on 2026-12-28.

**Type:** improvement.

**Outcome:** when a run stops for a person because a task is stuck, the person sees what the coder said without opening session logs.

**Stops covered:** any stop where a plan task, follow-up round or follow-up base merge waits for a person after a coder step finished: retries used up, who is at fault, a second request for tests, a tester that cannot be kept from the code, a broken test environment, a merge too large to review, and a follow-up round stopped because an agent changed the plan.

**Not covered:** budget stops, runs that end as failed, and stops outside a task (setup, planning, the final checks before shipping).

**Shown, from the coder's last step:**

- It replied: the reply, labelled as the coder's own claim, not checked by the factory.
- It crashed or timed out: the error the factory records for the step, labelled as an error and not as the coder's claim. Not the full session log.
- It succeeded with an empty reply: one line saying the coder gave no reply.
- It never ran, or the factory cancelled it because the tester failed: nothing new.

**Behaviour:**

1. The text is saved in the run's `evidence/` folder, stripped of control characters and then redacted with the trace's patterns. The file keeps the whole text.
2. `run.json` holds only a reference. The text never goes into the trace, `run.json` or the stop reason.
3. The stop message and `status <run>` name the file and show the first 1,500 characters, with a note when it was cut.
4. The dashboard's detail panel shows the same text and label as plain text, only while the run waits on that stop. There is still no route to evidence files, and the run list and cards do not carry the text.
5. At a stop that asks who is at fault, the judge's reason stays as it is and the coder's reply is shown beside it.
6. After `approve --fault`, a stop before the coder has run again still shows the earlier reply, because the kept work is still the coder's.
7. The text is no longer shown once the run continues or is rejected. The file stays until a later stop of the same task replaces it.

**Out of scope:** acting on the explanation, deciding whether the code or a test is at fault, the tester's or reviewer's replies, pull request text, and runs stopped by a budget.
