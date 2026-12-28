## Risk

low. One plan check. A plan that used such an ID would already crash partway through its run.

## Context

`parsePlanDir` collects plan problems, for both planners and after edits at the plan gate. Task IDs allow anything without spaces.

## Goals / Non-Goals

**Goals:** fail before any agent time is spent.

**Non-Goals:** a general rule for ID characters.

## Decisions

- **Reject rather than clean the ID in each file name.** One check covers every file that uses the ID, including ones added later.
- **In the plan checks, not the ID schema.** The schema's ID type also serves scenario IDs, which use `/`.

## Risks / Trade-offs

- A run already approved with such an ID now fails when its plan is read again → it could not have finished anyway.

## Verification

- ci: `npm run ci`
