## Why

In run `20261227034756-6ae8`, 5 of 20 review rejections were duplicate test files written by the coder, and weak locked tests could not be fixed: the coder may not change them, and a review finding about them went only to the coder.

## What Changes

- Only the tester creates, updates or deletes tests. The coder is told so, and test files it creates are removed.
- The reviewer lists missing or weak tests apart from its code comments. They go back to the tester, once per task, without sight of the implementation.
- The reviewer may ask only for tests of the spec, and the factory checks what each request names.

Depends on `role-scoped-task-instructions`, which adds the `[tester]` directions a request can name.

Not in this change: reviewing tests before they are locked, and returning tests that the coder or a failing check disputes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `verification-gates`: who may change tests, and how missing tests reach the tester.
- `role-execution`: what the coder is told.

## Impact

`src/pipeline` (loop, verdict, run inputs), `src/prompts/core.ts`, `docs/`. No new dependency.
