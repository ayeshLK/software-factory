## Risk

high. It lets an accepted test be weakened without a person, on the judgement of a model that has seen the implementation.

## Context

The green stage in `src/pipeline/loop.ts` sends every failure to the coder. The route back to the tester exists for review findings: a private copy, read denials, claim checks and a red check.

## Goals / Non-Goals

**Goals:** a failure reaches the role that can fix it; a person is asked when that is unclear.

**Non-Goals:** reviewing tests before they are locked; keeping work for other stops.

## Decisions

- **Every failure is judged**, with no rule-based shortcut. The run owner's choice: one route is easier to trust than several. It costs one reviewer call per failed attempt, counted in the call budget.
- **The factory's own gates are not judged.** Protected-file violations, missing interface names and the red check already name their role.
- **Reuse the return route** of review findings, with its own once-per-task count, so a broken test does not use up the round for a missing one.
- **The factory gives the tester no output.** The worktree's output can quote source, and even a run in the copy can reach it through linked dependencies. The tester runs the checks itself, inside its read boundary.
- **Grounding is checked, truth is not.** The factory checks the file and the spec reference exist. Whether the assertion really contradicts it is the judge's call.
- **Changed lines are computed by the factory** from the earlier and revised files and put in the pull request, fenced and capped, with risk at least medium. A person who merges then sees what was weakened.
- **A person can answer a judgement stop.** `approve --fault` keeps the worktree instead of stashing it, so the run saves what it needs to carry on: the protected tests with their content, the rounds used and a hash of the worktree. A changed worktree is refused, so nothing unchecked slips in as the tester's or coder's work. This is the part of screened item 4 that judgement stops need.
- **The person's answer is the authority.** A `test` answer needs no spec reference and no unused round. The note is passed as written; it comes from a person at the terminal, not from an agent.

- **Blind check for changed assertions.** The likely error is a judge talked round by the code it has seen, so the check gets the spec and the two versions only. It runs in an empty directory with the worktree denied, and the factory chooses the order. A different model lowers the chance of the same mistake.
- **Code is the default answer.** The judge's core layer says to blame a test only when the spec clearly contradicts it.
- **Measured before release.** `scripts/eval-judge.ts` runs labelled cases through the judge and the blind check with real models, by hand, and reports how often a good test was blamed or a weakening passed. Cases come from earlier runs and grow from overruled judgements.

## Risks / Trade-offs

- The judge blames the test to get code through → claims kept, spec reference required, one round, changed lines shown, risk raised.
- A wrong assertion is replaced by an empty one → it must still fail on the starting commit and the reviewer reviews the result.
- The judge's wording leaks the implementation → the request is limited to the spec; the wording cannot be verified.
- The judge and the final reviewer are the same model, so the review is not an independent check → the blind check, and the changed lines in the pull request.
- A vague spec leaves both versions looking right → the run asks, which is wanted, as the spec needs fixing.
- The blind check adds a call and can fail to tell → only when lines are changed or removed.
- Saved state and worktree drift apart → the hash is checked before the answer is taken.
- A flaky failure is judged "cannot tell" and stops runs often → the reason is shown; watch this in the first runs.
- Errors that appear only with the implementation give the tester no output → it has the request in spec terms.

## Verification

- ci: `npm run ci`
