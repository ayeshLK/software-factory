## Title

Save output of failed follow-up checks

## Why

When a pinned command fails in the final checks of a follow-up round, the factory records only the command's name and throws its output away. The person the run stops for cannot see why it stopped. In run `7d2d` the cause was found only by putting a temporary `npm` wrapper on the `PATH`. The ship gate already keeps this output, and the run-trace requirement "Failing evidence kept beside the log" asks for it from every failing gate.

## What Changes

- When a pinned command fails in a round's final checks, the failing commands' output is written to a new evidence file of the run, in the ship gate's format.
- The round's `final-verification` gate event references the file, and the stop reason names it.
- Each failure gets its own file. No earlier evidence file is overwritten.
- The output is in the evidence file only, not in the trace, `run.json` or the stop reason.
- A round whose commands pass writes no file and behaves as now.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `pr-follow-up`: "Every push is verified and its risk recorded" now also says that the output of failed final checks is kept, and where.

## Impact

- `src/approval/follow-up-push.ts`: the final checks of a round.
- `test/`: follow-up push tests.
- `docs/follow-up.md`: where to find the output.
- No new setting, dependency, event field or run file field. Export and archive need no change.

## Requirements Brief

Confirmed by the requester on 2027-01-01.

**Type:** improvement. It closes a gap against an existing run-trace requirement, with the spec written first.

**Outcome:** when a follow-up round stops because a pinned command failed in its final checks, a person can open one file and see why.

**Expected behaviour**

- When one or more pinned commands fail, their output goes to a new evidence file of the run, in the ship gate's format: command, name, exit code or "timed out", then output.
- The round's `final-verification` gate event references the file, so export and archive include and redact it like other evidence.
- An existing file is never overwritten, whether it came from the ship gate, an earlier round or an earlier attempt in the same round.
- The output appears only in the evidence file, not in `events.jsonl`, `run.json` or the stop reason.
- The stop reason names the file.
- If all commands pass, no file is written and no reference is added. This includes a round that stops only on traceability.

**Choices**

- The file is `evidence/follow-up-final-verification-<n>.txt`, where `<n>` is the next unused number across the whole run.
- The stop reason uses the wording of other stops: `final checks failed: test (details in evidence/follow-up-final-verification-1.txt)`.
- When a commit is pushed during failing checks and they run again, each failure keeps its own file, and the stop reason names the one from the last run of the checks.
- The evidence stays in the run's existing directory, `.git/factory/runs/<run>/evidence/`. `docs/follow-up.md` gives this full path.

**Not included:** the ship gate, saving traceability problems (the trace check is already recorded), the time limit of the checks, showing evidence on the dashboard, and moving run state to the software factory home.
