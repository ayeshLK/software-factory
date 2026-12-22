# Tasks

## 1. Warn and re-run

- [x] 1.1 In `src/orchestrator/drive.ts`, replace the refusal in `approveAndContinue` with a warning through `deps.out` and let the run continue, and update `BLOCKED_HINT` to list the three ways forward. Verify with tests in `test/cli.test.ts` and `test/approval.test.ts` for the "Approved without any fix", "Still failing" and "Approved after a fix" scenarios, and that the "Final check fails" output lists the ways to proceed.
- [x] 1.2 Update the "When the final checks block a run" section in `docs/configuration.md`. Verify `test/docs.test.ts` passes.
- [x] 1.3 Run `npm run ci` and `openspec validate --specs --strict`, and confirm both pass. (verify-only)

## Workflow follow-up

- Archive the change after the pull request is merged.
