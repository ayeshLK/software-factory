## Why

In run `20261225101103-bdfd`, adding a CLI command meant editing a test file that carried `scenario:` claims from earlier changes. Once the file was changed, every claim in it was judged against the current plan, and the older ids were rejected. The tester removed them to get past the check, the reviewer rightly rejected the removal, and the coder may not edit the tester's files. Two tasks ran out of retries with all pinned commands passing, and the merged pull request lost existing coverage claims.

## What Changes

- A claim of an id that is not in the plan is judged only where the run adds it: a claim the same test file already made at the commit the run started from is left alone. This applies to the check after each task and to the final check.
- The tester's core prompt tells it to remove only the claims of scenarios the plan removes or replaces, and to keep the rest.
- The claims the run above removed are restored.

Out of scope: showing the reviewer the design, and sending review comments about test files back to the tester.

## Capabilities

### New Capabilities

### Modified Capabilities
- `verification-gates`: claims a test file already carried are not judged as unknown.

## Impact

- `src/verify/traceability.ts`, `src/pipeline/loop.ts`, `src/prompts/core.ts`, `docs/configuration.md`, tests.
- A claim of a removed scenario that the tester leaves in a file is no longer caught by the factory.
