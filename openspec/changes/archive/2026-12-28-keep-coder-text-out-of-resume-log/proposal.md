## Why

A run approved from the dashboard is carried on by a background `resume --no-prompt` whose output is saved to `dashboard-resume.log`. If the run stops again, the coder's last reply is printed there, leaving a second copy that stays after the stop. The reply may quote source files, and it is meant to be stored only in its evidence file.

## What Changes

- `resume --no-prompt` no longer prints the coder's kept text. It still names the evidence file, and says to read it with `software-factory status <run>`.
- Every other stop message, `status` and the dashboard's run panel show the text as before.

Not in this change: removing copies already written to existing logs, and a way to tell the dashboard's resume apart from one a person types.

This builds on `show-coder-explanation`, which must be merged and archived first.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `run-lifecycle`: where the coder's last step is shown.

## Impact

`src/cli.ts`, `docs/configuration.md`, `docs/control-plane.md`. No new dependency.
