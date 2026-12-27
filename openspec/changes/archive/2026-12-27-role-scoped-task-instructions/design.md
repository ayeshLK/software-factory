## Risk

medium. It changes what every agent is told, adds a reason for the reviewer to reject and narrows whose pull request comments are considered. No approval or budget changes.

## Context

`parseTasks` reads only task lines; indented lines under them are ignored. `planContext` builds the same plan and task text for every role. The reviewer's input has no design. A parallel coder is recognised by an empty list of protected tests.

## Goals / Non-Goals

**Goals:** each role reads its own directions; the reviewer judges against the decisions a person approved.

**Non-Goals:** enforcing the directions by code; who may add tests; reviewing tests before they are locked; a way for the coder to dispute a request; review severity.

## Decisions

- **Tagged lines under the task, not end-of-line markers.** Directions are sentences and can hold parentheses, which the markers cannot. Each task gains `coderNotes` and `testerNotes`; `description` keeps the shared text, so commit subjects and the pull request list are unchanged. `tasks.md` is already in the plan hash.
- **Strict about text that would be lost.** An unknown tag, an unindented tagged line and a continuation line are plan problems. A tag is a word of two or more letters in brackets after `- ` and followed by a space, so checkboxes and links are not tags.
- **The factory selects.** `planContext` takes the audience. Nothing asks an agent to skip lines. A review comment can quote a `[tester]` direction, so word-for-word quotes are removed from the coder's feedback; a paraphrase is not detected.
- **The design is read with the plan** into an optional `design` field and added by the task and merge review inputs, not by `planContext`, so no other role's input grows. All of the file is given; choosing sections would need a format the planner does not follow today.
- **What beats the design.** Only scenarios, because they are the tested contract. Follow-up rounds are left as they are and get no design: a binding design there would let the reviewer block a change a person asked for, and an override through comments is deferred.
- **"Departs from a design decision" is a rejection reason.** Without it the reviewer could not reject the rounding mistake seen in run 6ae8. It widens rejections, so it applies to decisions, not to the whole document.
- **Only trusted commenters by default.** The setting exists; only its default changes. Anyone on a public repository could otherwise steer a run.
- **The tester's list is in its reply.** The factory does not parse it; it is a self-check.

## Risks / Trade-offs

- A planner may still put behavior on a `[coder]` line, hiding it from the tester → the guidance says not to, and a person sees the labels at the plan gate.
- A binding design could make the reviewer reject harmless differences → limited to decisions, and each rejection names the design line.
- A long design makes review calls dearer → small next to the diff.
- Prompt wording cannot be proven by unit tests → the evals below.
- A person without write access can no longer steer a follow-up → intended; `everyone` restores it, and the release note says so.
- The design does not bind follow-up rounds → left with the deferred override.

## Evals

A throwaway script outside the repository, since it calls real models and tests must stay hermetic. Results go in the pull request.

- Tester: task 3.1 of run 6ae8, old and new wording, several times; count the `SIGKILL` assertion.
- Reviewer: task 2.1 of that run, with code that rounds down and code that keeps fractions, with and without the design, several times; the first should pass and the second be rejected with the design line.

## Verification

- ci: `npm run ci`
