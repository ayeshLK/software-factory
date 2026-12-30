# Design

## Risk

high. It changes the build loop, what a reviewer's rejection means, and how a person answers a stopped run.

## Context

`runWorkItem` in `src/pipeline/loop.ts` sends a rejection's comments to the coder as one block of text. Each review starts fresh and does not see earlier comments. `approve --fault` already shows how a stop can keep its work: `stopKeepingWork` saves the protected tests and a hash of the worktree, and `approveRun` in `src/orchestrator/drive.ts` takes the answer. The coder's input does not hold `design.md`, but the coder can read it in the worktree.

## Goals / Non-Goals

**Goals:** a contested request is settled by the reviewer or a person, never by the coder alone; no stop repeats for a line that is settled.

**Non-Goals:** answering a conflict from the dashboard; follow-up rounds and base merges; amending the plan (item 15); showing the reviewer its earlier comments after a conflict is settled; reading any free text except the one `CONFLICT` line; new counts in `report --all`.

## Decisions

- **The factory checks the quote, not the claim.** It finds the line in the approved design; whether the request contradicts it is for the reviewer and then a person.
- **A whole line must match.** A fragment such as "the" would match anything; spaces around the line and its list marker are ignored because they are easy to lose when copying.
- **Only the first `CONFLICT` line counts.** The request allows one line per reply, and picking among several would be guessing.
- **"Leaves the code" means that no path changed in the coder's step**, apart from new test files, which the factory removes anyway. A step that changed code has answered the review in code.
- **The pinned commands run before the reviewer reconsiders.** Reconsidering can approve the work, and work is never approved on failing checks. If they fail, the failure is judged and the report is dropped and not listed; the coder can report again.
- **Reconsidering is a full review that replaces the attempt's ordinary one.** A separate yes or no question would need another review after it, and that review would not remember the withdrawal.
- **The reviewer sees the contested comments in this one step.** It cannot reconsider a request it cannot see. Later reviews do not get them.
- **The reply names the contested request apart from the rest.** Comments are one text that the factory does not parse, so only the reviewer can split them. Without the split, `--keep-design` could drop a valid defect.
- **An unusable reply stops the run.** Nothing shows a withdrawal, and a person is the safe reader. All the comments the coder answered are then the request, because no split exists.
- **After `--keep-design` with nothing else to change, the work is reviewed again without a coder step.** Work is still accepted only after a reviewer approves it, or after the reviewer's only objection is one a person has already ruled out.
- **A repeated line is settled by the factory.** When the reviewer insists on a line a person kept, the factory drops the request. With no other change the reviewer has no objection left, so the task is done.
- **Later steps see the line and the decision only, unless the review was taken.** The owner ruled out showing earlier comments. An accepted request is different: it is a person's instruction, and the reviewer and judge need it to know what the design no longer rules.
- **The tester is not told about a decision.** It works from the plan without sight of the code or the review. If a taken change breaks a locked test, the existing judgement decides or asks a person.
- **Decisions are kept in the run record per task**, so a restarted task keeps them and other tasks never see them.
- **The stop reuses the saved state of a judgement stop**, with its own record in the run, so a fault answer and a conflict answer cannot be mistaken for each other.
- **The trace gets answers only.** The line and request go to the run record, the stop reason and the evidence folder. Exact copies of them in a reviewer's concern are replaced before the concern reaches the trace.
- **Risk is unchanged by a conflict.** The run owner chose this; the pull request states the departure.
- **The pull request shows the text fenced and cut to 500 characters each**, as changed test lines are, so it can neither render nor mention anyone.

## Risks / Trade-offs

- The coder reports conflicts to avoid work → the line must exist, the reviewer reviews the whole diff again, and every report is listed in the pull request.
- The reviewer withdraws a valid request too easily → the report and the comments are listed for the person who merges.
- `--keep-design` covers a line, so a different request about the same line is dropped too → it is listed in the pull request.
- The coder misquotes a long line → the report is ignored and the attempt goes on as today, at the cost of a review.
- Reports use up attempts → they count against the task's retry limit as any attempt does, so they cannot loop.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license headers: `npm run license:check`
- dependency licenses: `npm run deps:check`

## Setup

- install: `npm ci`

## Assumptions

- A person's decision still applies if the task is started again later.
- A departure from the design does not raise the pull request's risk level.
- The dashboard, `run.json` and an export may hold the line and the request; only the run trace must not.
- A report counts as one attempt, and the reconsideration as one call of the call budget.
- "Once" means once per report: a report on another line, or on a line whose request was withdrawn, is reconsidered again.
- For a withdrawn request the pull request shows all the comments the coder answered, because the reviewer names a request only when it insists.
- When a person takes the review and the task is later started again, the coder is told to make the accepted change from the start.
