# Design

## Context

`runWorkItem` in `src/pipeline/loop.ts` takes up a person's answer from `run.judgement` and the saved task state.

- For `test` and `both` it puts the person's note into `testRequest` as a stand-in request, `{ for: "a person's answer" }`. When reads cannot be denied, `stopForTests` saves that stand-in as `requests`, over the reviewer's, and saves an empty judge's note. After `test` the failing output is lost too.
- For `code` with `item.skipCoder` it sets `needsTests` and `testFeedback`, which starts the ordinary tester step in the live worktree with the note or the review comments.

## Decisions

- **Save the person's note in its own optional field of `SavedTask`, with whether it was also meant for the coder:** requests, note, failing output and judge's note then never have to be taken apart again, and older state files still load.
- **At the isolation stop after a person's answer, save `pendingRequests`, `lastJudged.failure` and `lastJudged.note`, not `testRequest` and `codeFeedback`:** the originals are already in memory, and `codeFeedback` has the note mixed in, which would nest at each stop.
- **The stand-in request stays as the in-memory trigger for the tester's round and is never saved or shown:** this is the smallest change that fixes the loss.
- **A new note replaces the kept one, and its own answer decides who it is for:** the person's latest word counts, and two notes may contradict each other. A blank note counts as none.
- **A kept note reaches only the roles of the answer it came with:** a note about tests would tell the coder to change what it may not touch.
- **The new stop message lists the reviewer's requests and only says that a note was kept:** the person knows the note, and it is not a request. With no requests, as after a judge's stop, the message says the tests cannot be corrected and lists nothing.
- **The isolation stop keeps `unsure` as its fault:** the first answer was already counted against the judge, and a second count would overstate disagreement.
- **Refuse `code` in a round with no coder, and do not run the tester in the private copy instead:** chosen by the requester; there is no coder to be at fault, and `code` would only be another name for `test`.
- **Keep accepting `both` there and document that it acts as `test`:** chosen by the requester; it already uses the private copy.
- **Refuse in `approveRun`, before the worktree comparison, the trace event and any save:** an `ApprovalRefusedError` there leaves the run waiting exactly as it was.
- **One helper, `roundHasNoCoder(store, run)` in `src/run/triage.ts`, decides from the round's saved requests:** it also works for runs that stopped before the upgrade. It is true only for an active round with at least one request, all of kind `test`. `approveRun` and `showRunState` use it.
- **The helper returns false when the requests cannot be read:** `status` must not fail over them, and the loop stays safe either way.
- **Remove the loop's branch that sends a `code` answer to the tester:** a saved answer then falls through to the checks and the review, and the requests stay pending. This is the guard behind the refusal.
- **If the checks fail after such a resumed answer, the round's ordinary retry applies:** that step is out of scope here, and it gets the failing output, not the person's answer.

## Risks / Trade-offs

- The ordinary tester steps of a tests-only round still run in the live worktree. Known and left open by the requester.
- A person who used `--fault code` in such a round must now choose another answer; the message says which.

## Risk

high: it changes how a person's approval is taken and guards the rule that the tester never sees the implementation.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license-headers: `npm run license:check`
- dependency-licenses: `npm run deps:check`

## Setup

- install: `npm ci`

## Red check

- vitest: `npx vitest run {testFiles}`

## Assumptions

- The requester confirmed the brief with its recommended options: refuse `code`, keep `both`, and let a new note replace the kept one.
- A note is kept only across a stop over read isolation, not across other repeat stops.
- State files and run records from earlier versions must still load. Requests an earlier version already overwrote cannot be recovered.
- The person's note may be saved in the run's `state/` folder, which holds the same kind of data today and is left out of exports. It is not written to the trace.
