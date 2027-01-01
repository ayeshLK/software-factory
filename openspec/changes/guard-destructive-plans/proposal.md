## Title

Make planners settle what may be deleted

## Why

A plan was approved that removed things identified only by name, without saying where they were or whose they were, and the run then deadlocked. Nothing in the planner's instructions asks for this. A plan for destructive work must settle what may be removed, and what must not be, before any code is written.

## What Changes

- The core planner prompt gains a rule for changes that delete or overwrite anything that may hold someone's work or data. The plan must identify what may be removed by location and owner, hold a scenario for what is left alone and one for refusing when identification is uncertain, and say how a person can recover.
- The rule says what it does not cover: edits to the project's own tracked source, and changes that delete and overwrite nothing.
- Each planning mode says what to do when these points cannot be settled: ask the user (interactive), or choose the narrowest certain set and record it as an assumption (headless).
- `docs/configuration.md` describes the rule.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `planning`: planners are told what a plan for destructive work must settle.

## Impact

- `src/prompts/core.ts`: the plan rules shared by both planners, and the text of each planning mode.
- `docs/configuration.md`: one paragraph.
- Every future plan is written under the changed instructions. No configuration or stored format changes.

## Requirements Brief

Confirmed by the user.

- **Type:** improvement to the planner's instructions.
- **Problem:** an approved plan removed things identified only by name, and the run deadlocked.
- **Outcome:** a plan for destructive work settles what may be removed or replaced before any code is written.
- **Applies when:** what is delivered (software, a script or a migration) deletes or overwrites, when it runs, anything that may hold someone's work or data: files, folders, branches, worktrees, stored records. The coder's edits to the project's own tracked source are not covered.
- **The plan must then:**
  1. state exactly what may be removed or replaced, and how it is identified: its location and who or what owns it, not its name alone;
  2. have a scenario for what must be left alone;
  3. say, with a scenario, that when identification is uncertain the action is refused and nothing changes;
  4. say how a person can recover what was removed or replaced, or state plainly that they cannot.
- **When these cannot be settled:** the interactive planner asks the user before presenting the brief. The headless planner chooses the narrowest set it can identify with certainty, has everything else left alone, and records that under `## Assumptions`.
- **Does not apply:** a change that deletes and overwrites nothing gets none of these items, and no "not applicable" note.
- **Where:** the core prompt layer, for the OpenSpec and the built-in planner, in interactive and headless mode, so no prompt file can remove or replace it.
- **Verified by:** tests of the assembled planner prompts, including with a replacing prompt file. They check the instructions, not whether a model follows them.
- **Not included:** a new role or review step, a check by the factory that a plan follows the rule, changes to other roles' instructions, and any change to what the factory itself deletes.
