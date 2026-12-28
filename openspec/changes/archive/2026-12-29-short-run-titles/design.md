# Design

## Context

See proposal.md for the motivation. Both planners write the same files, read by `parsePlanDir`, and share one core prompt text, `PLAN_CONTRACT`. The plan gate shows a summary and takes `y/N`; the person edits the plan files while it waits, and `approvePlan` reads them again. The card and the panel heading both get their text from `runTitle` in the board script.

## Goals / Non-Goals

**Goals:** one short, human-approved name per run, shown wherever the request stands in for a name today.

**Non-Goals:** checking the style of a title, or using it for anything but display.

## Decisions

- **The title is a `## Title` section in `proposal.md`**, because both planners already write that file and the person can edit it like the rest of the plan. A new file or front matter would need its own reader.
- **One function, `usableTitle` in `src/planning/title.ts`, cleans and judges a title.** It takes the text or `undefined` and returns `{ title }` or `{ problem }`, so the plan reader and the prompt cannot disagree. The limit is the exported constant `MAX_TITLE`, 100.
- **It cleans with `stripControls`, then trims, then measures**, so invisible characters do not count. Length is counted in code points, so an emoji is one character.
- **Its problems read `the plan has no title`, `the title has more than one line` and `the title has <n> characters; the limit is 100`**, so the summary and the prompt can show them as they are.
- **The planner is told 60 characters and the factory accepts 100**, because planners drift towards a stated limit and short titles scan better, while a slightly long one is still better than none.
- **The plan carries `title` or `titleProblem`, both optional, and neither is added to the plan's problems**, so a bad title cannot cause a retry.
- **A too long title is not cut**, because a cut title can mislead; the person is asked instead.
- **The question is asked in the approval prompt, not by the planner**, because a person is always there, also for headless planning, and it works the same for both planners.
- **`ApprovalRequest` gets an optional `titleNeeded: () => boolean` and `ApprovalDecision` an optional `title`.** `CliChannel` calls the function only after a yes, so a title fixed in the file while the prompt waited is seen. A channel that ignores the field behaves as today.
- **`titleNeeded` is false when the edited plan is not valid**, because the approval is about to fail and a typed title would be lost.
- **`approvePlan` takes the typed title as an option and prefers the plan's own**, and passes the typed one through `usableTitle` again, because a channel is replaceable and its answer is input.
- **`run.title` is set only in `approvePlan`**, so an unapproved title is never shown as the run's name.
- **A typed title is not written into the plan files**, because the plan is what the person read and approved, and the title is only a label.
- **The trace gets no title**, because it holds metadata only.
- **`runTitle` in the board script prefers `title`, and the panel passes the run's title to it**, so the card and the heading share one fallback. Both already set `textContent`, which makes markup inert.
- **The `status` list shows the whole title**, because its limit of 60 characters exists for requests and a title has its own limit.

## Risks / Trade-offs

- An approval without a usable title takes one more answer → Enter skips it, and closed input counts as Enter, so scripts that pipe `y` still work.
- A title can misdescribe the work → a person sees it first at approval, and the full request stays one click away.
- An older version of the factory drops the title when it saves the run → the run then looks as it does today.

## Risk

medium: it changes the approval prompt and adds an optional field to the stored run, but not who approves, what is approved or how a plan is judged.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license: `npm run license:check`
- deps: `npm run deps:check`

## Setup

- install: `npm ci`

## Assumptions

- The limit of 100 characters is fixed, not a setting.
- Until the plan is approved, a card in the Plan approval column shows the request, even though the draft plan has a title.
- The first line of the plan gate's summary may change for every plan, because the prompt must show the title or say why there is none.
- Decision dialogs and commands keep naming a run by its id.
- Exports carry the title as part of `run.json`, as they carry the request.
