## Context

`src/prompts/core.ts` builds the core layer in code. Both planner prompts are made of the shared `PLAN_CONTRACT`, then `INTERACTIVE` or `HEADLESS`. `assemble` puts the core before the role layer and additions, so prompt files cannot change it. Similar planner rules, such as "Not in this task:", are bullets in `PLAN_CONTRACT`.

## Goals / Non-Goals

**Goals:** a plan for destructive work says what may be removed, what may not, when to refuse, and how to recover.

**Non-Goals:** a new role or review step; a check by the factory that a plan follows the rule; changes to other roles' instructions; any change to what the factory itself deletes.

## Decisions

- **One bullet in `PLAN_CONTRACT`**, because both planners and both modes share it and no prompt file reaches it.
- **The trigger is what is removed or replaced when the delivered work runs**, because nearly every change edits tracked source, which git and the pull request already protect.
- **What may be removed and how to recover go in the plan's `design.md`; what is left alone and the refusal are scenarios**, because the last two are visible behavior that a test must hold.
- **The bullet ends by saying to add nothing, not even a note, when it does not apply**, because an unconditional checklist would pad every plan.
- **What to do when the points cannot be settled goes in `INTERACTIVE` and `HEADLESS`, not in the bullet**, because a headless planner must never be told to ask.
- **Tests look for the rule's key terms in the assembled core layer**, because the sentences may be reworded later without changing the rule.

Text of the bullet:

> When the change deletes or overwrites anything that may hold someone's work or data (files, folders, branches, worktrees, stored records), the plan must settle this before any code is written. In design.md, state exactly what may be removed or replaced and how it is identified: its location and who or what owns it, never its name alone. Also state there how a person can recover what was removed or replaced, or say plainly that they cannot. Write a scenario for what must be left alone, and a scenario in which identification is uncertain, the action is refused and nothing changes. This covers what the delivered software, a script or a migration removes or replaces when it runs, not edits to the project's own tracked source. When the change deletes and overwrites nothing of this kind, add none of these items and do not mention them.

Text for interactive mode:

> If the change deletes or overwrites such work or data and you cannot tell what may be removed or replaced, or who or what owns it, ask the user before presenting the brief.

Text for headless mode:

> If the change deletes or overwrites such work or data and you cannot tell what may be removed or replaced, or who or what owns it, choose the narrowest set you can identify with certainty, have everything else left alone, and record that under "## Assumptions".

## Risks / Trade-offs

- A model may not follow the rule, and the factory does not check → the person at the plan gate still decides.
- The planner may apply the rule too widely → the bullet names what it does not cover.

## Risk

medium: the change is text only, but it alters the core instructions behind every future plan.

## Verification

- ci: `npm run ci`

## Setup

- install: `npm ci`

## Red check

- test file: `npx vitest run {testFiles}`

## Assumptions

- The refusal in point 3 needs its own scenario, as it is visible behavior.
- Points 1 and 4 belong in the plan's `design.md`, which holds the plan's decisions and which the reviewer receives.
- The paragraph in `docs/configuration.md` is wanted, as the user confirmed the brief without removing it.
- Tests can show that the instructions are present, not that a model obeys them.
