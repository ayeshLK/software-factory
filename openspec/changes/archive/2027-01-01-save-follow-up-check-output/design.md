## Context

`pushFollowUp` in `src/approval/follow-up-push.ts` runs the pinned commands with `runCommands`, logs a `final-verification` gate event with the failing names, and stops the run with `final checks failed: ...`. The results, which hold the output, are then dropped. `shipGate` in `src/approval/ship-gate.ts` writes `failureFeedback(results)` to `evidence/final-verification.txt` and sets `evidenceRef` on the same kind of event.

`exportRun` copies and redacts every file under the run's `evidence/` directory, and `archiveRun` uses it, so a new file there is covered already.

## Decisions

- **Format with `failureFeedback` from `src/verify/evaluate.ts`:** it is what the ship gate uses, and it leaves out commands that passed.
- **Write to `runFiles(store, run.id).evidence`:** `pushFollowUp` already has the store, so neither its signature nor `drive.ts` changes.
- **Name the file `follow-up-final-verification-<n>.txt`:** it differs from the ship gate's `final-verification.txt` and from the names the build loop gives its evidence.
- **Count `<n>` across the run, not per round:** approving at the round limit sets the round count back to 1, so a name built from the round could repeat.
- **Create the file exclusively (`wx`) and take the next number when it exists:** the file system then guarantees that nothing is overwritten, with no counter to store.
- **Write the file before appending the gate event:** an event never references a file that does not exist.
- **Write it before checking whether the remote moved:** the gate event is logged at that point, and every failing event must have its evidence even when the checks then run again.
- **Put `(details in <file>)` straight after the failing command names, before any traceability problem:** the file explains the commands only. Example: `final checks failed: lint; test (details in evidence/follow-up-final-verification-1.txt); <traceability problem>`.
- **Write nothing when only traceability fails:** there is no command output to keep, and the trace check is recorded already.
- **Do not redact the local file:** the ship gate does not either, and export and archive redact it.

## Risks / Trade-offs

- A round approved many times without a fix leaves one file per failure. Each is small, because `runCommands` keeps only the last 6,000 characters of a command's output.
- The start of a long output is lost for the same reason, as at the ship gate.

## Risk

low: it adds one local file and one reference to a stop that already happens, and does not change when a round is pushed or stopped.

## Setup

- install: `npm ci`

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license headers: `npm run license:check`
- dependency licenses: `npm run deps:check`

## Red check

- vitest: `npx vitest run {testFiles}`

## Assumptions

- The limit of 6,000 characters per command is enough to see why a check failed, as at the ship gate.
- An unredacted local file is acceptable, because the run directory stays on the user's machine and the ship gate's file there is not redacted either.
- A failure to write the evidence file, for example on a full disk, surfaces as an error, as at the ship gate.
