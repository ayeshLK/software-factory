## 1. Claims a file already carried

- [x] 1.1 Judge unknown claims only where the run adds them, in the check after each task and in the final check, as in the design. Verified by tests of the final check and of the build loop.
- [x] 1.2 Tell the tester to keep earlier claims, and update `docs/configuration.md`.

## 2. Restore

- [x] 2.1 Restore the claims removed by run `20261225101103-bdfd` in `test/cli.test.ts`, `test/control-plane-docs.test.ts` and `test/control-plane-board-decisions.test.ts`.

## 3. Check

- [x] 3.1 Run `npm run ci` and `openspec validate --specs --strict`.
