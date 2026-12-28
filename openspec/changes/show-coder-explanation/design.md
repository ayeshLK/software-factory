## Context

`step()` in `src/pipeline/loop.ts` gets the coder's reply as `StepResult.output`. The loop reads it only for `SUPERSEDED:` lines. A task's stop leaves `runWorkItem` in several places: the retry limit, `stopKeepingWork`, `stopForTests`, and direct moves to `awaiting_human` followed by `StopRun`.

## Goals / Non-Goals

**Goals:** a person who must decide about a stuck task sees what its coder last said, safely.

**Non-Goals:** acting on the text, judging it, showing other roles' replies, putting it in a pull request, or showing it for budget stops.

## Decisions

- **Remember in `step()`, write at the stop.** Every coder call passes through `step()`, merge resolution included, and only a stop needs a file.
- **One place attaches it.** `runWorkItem` attaches the report on its way out when the run is in `awaiting_human` and the stop did not come from `stopForBudget`, so that one rule covers every kind of task stop.
- **A cancelled step clears what was remembered.** Its abort error comes from the factory and says nothing about the task.
- **An error replaces an earlier reply.** The stop concerns the last attempt, and an older reply describes older work. The text is `StepResult.error`, never `output`, because a CLI can put its own error in `output`.
- **`run.json` holds a reference in `coderReport`** (task id, attempt, whether it is a reply, an error or nothing, and the file), so that `run.json` and its exports carry no agent text.
- **The stop reason is unchanged.** It is shown on cards and matched by other code, so the report is printed as separate lines.
- **`transition()` drops `coderReport` on every move, and `finishClosedFollowUp`, which does not use it, does too.** A stale reply then cannot appear on a later stop.
- **`SavedTask` carries the reference across `approve --fault`,** because the kept work is still what the coder described. The file is still there, so the text is not copied.
- **Clean, then redact, then store, then cut.** A control character could split a secret and hide it from a pattern, and a cut could leave half of one. Everything shown is read from the stored file, so no view can miss a step.
- **Redaction uses the same options as `export`:** the configured patterns and names, and the CLI's parent environment. `DriveDeps` and `WorkItemInput` take them as an optional field; without one the process environment is used.
- **One module, `src/run/coder-report.ts`, builds the label and the cut text** for the stop message, `status` and the dashboard, so that the three cannot drift apart.
- **Text is indented in the terminal,** so that a reply cannot pass for a line of the factory's own.
- **The first 1,500 characters are shown,** because replies usually lead with the outcome and the file has the rest. Counting is by code point, so that no character is split.
- **The dashboard gets the text inside the run detail, not from a new route.** An evidence route would open every evidence file; this opens one cut and redacted text.
- **The panel sets `textContent`,** as it does for the reason, which makes markup inert.

## Risks / Trade-offs

- The coder's claim may be wrong and sway the person → the label says it is a claim and is not checked.
- Redaction is best effort, so a reply may still quote something private → it stays on the machine, and the dashboard needs its token.
- A process killed between the stop and the attachment loses the text → the stop itself is intact, and the session log still has the reply.

## Risk

medium: it relaxes the control plane's metadata-only rule for one redacted text and touches the build loop's stops, but changes no approval, budget or routing.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license: `npm run license:check`
- deps: `npm run deps:check`

## Setup

- install: `npm ci`

## Assumptions

- A follow-up base merge counts as part of the follow-up round, so its stops are covered.
- A stop that ends the run as `failed`, such as an agent changing the plan during a plan task, shows nothing new, because it does not wait for a person.
- The error shown is the short one the factory already records for a failed step, not the session log.
- 1,500 characters is a fixed limit, not a setting.
- Evidence files that exist today, such as `<task>-<attempt>-coder-step.txt`, stay as they are.
- A later follow-up round replaces the coder file of an earlier one.
- Exports need no change: they copy evidence files and redact them again.
