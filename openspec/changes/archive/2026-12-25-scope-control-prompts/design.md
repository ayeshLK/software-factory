## Context

`reviewer.review` in `src/prompts/core.ts` is one sentence about the JSON verdict. The same prompt serves the task review, the follow-up review (restated requests) and the base-merge review, so its wording must not assume a task line is always present. The review input already carries the plan, the task and its scenarios (`reviewPrompt` in `src/pipeline/prompts.ts`), so the reviewer has what it needs to judge scope. The verification-gates spec already says the reviewer reviews "for quality, security and scope creep"; the prompt never says so.

The coder core prompt covers protected tests and claim syntax only. `PLAN_CONTRACT` describes the plan files and the task markers; a task description is free text, so a sentence in it needs no parser change.

The evidence from `2d79`: `design.md` section 3 named the exact mechanism, the task text did not repeat it, and nothing told either agent to stop there.

## Goals / Non-Goals

**Goals**
- A review rejection is tied to the task, a covered scenario, a defect in the changed code, or an out-of-plan addition, so that fixing it ends the dispute.
- Extra hardening the reviewer finds still reaches a person, as a `concern`.
- The coder adds nothing the plan does not name.

**Non-Goals**
- A gate that compares the diff with the task's files or interface.
- Escalating to a person after repeated rejections.
- Changing the red check, step limits or budgets.
- Changing the review verdict format.

## Decisions

**Reject for four reasons only.** The task's behavior or a covered scenario is not met; the changed code has a defect; the changed code has a security problem; the diff adds a file or mechanism the plan does not name, or an unrelated file. Everything else, including edge cases the scenarios do not cover, goes in `concerns`. Defects and security stay rejectable because the reviewer is the safety net for them, and "out-of-plan addition" gives the reviewer a way to reject work like `process-tree.ts` once, with a fix the coder can carry out by deleting it.

**Cite the ground.** A rejection's comments name the task line, scenario id or file. This is prompt text, not a parsed field, so the verdict format and the parser do not change.

**One wording for all review inputs.** The text says "the work the input describes (a task, restated requests or a merge)" and keeps the four reasons generic.

**The coder is told the same limit from the other side.** It may not add what the reviewer would reject as unnamed, and it takes the plan's "Not in this task" sentence as binding.

**The planner states exclusions only when invited.** A task whose spec or design invites over-building (security, process handling, caching) ends with "Not in this task: ...". Other tasks omit it, so the sentence stays meaningful.

## Risks / Trade-offs

- A reviewer that follows the rule may let through hardening that a person would have wanted. It is reported in `concerns`, which the factory records and the PR shows, so a person still sees it.
- A coder told to stay in scope may skip a needed change the plan forgot. The reviewer then rejects for a missing behavior, and the cost is one retry, not six hours.
- Prompt text can only steer. If runs still loop, the next step is the diff-scope gate and non-convergence escalation, named above as separate changes.

## Assumptions

- The reviewer prompt can be reworded without changing the JSON the factory parses.
- Task descriptions accept a trailing sentence; the parser reads markers only from the parenthesised group.
