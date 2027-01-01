## Title

Skip pull request comments that may hide text

## Why

The comment filter deletes everything after a `<!--` that has no closing `-->`, even in the middle of a sentence, where GitHub shows it as typed. A CodeQL finding that quoted `<!--` reached the reviewer as half a sentence, and the run left it to a person. When the filter does cut a comment, nobody is told.

## What Changes

- A `<!--` with no closer in ordinary text is kept, with the text after it.
- A comment with an unclosed `<!--` that is or may be hidden is skipped whole: no agent sees any of it.
- The watcher warns once about each skipped comment, with its author and link but not its text, and `status` lists it as a suspicious comment.
- Invisible characters and closed HTML comments are removed wherever they are, as now.
- The spec states exactly which text counts as hidden.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `pr-follow-up`: defines hidden text, and adds skipping and reporting of comments that may hide text.

## Impact

- `src/run/comments.ts`: the filter and the selection of comments.
- `src/orchestrator/drive.ts`: the watcher's check of a pull request.
- `docs/follow-up.md`: what is skipped, and how to get a genuine request handled.
- No new setting, dependency or run file field.

## Requirements Brief

Confirmed by the requester on 2027-01-01.

**Type:** bug fix to a security filter, with the spec written first.

**Outcome:** a comment that only quotes `<!--` in a sentence reaches the reviewer whole. Text that is or may be hidden never reaches an agent, and the person is told when a comment is skipped for it.

| Comment contains | Result |
|---|---|
| `<!--` quoted in an ordinary sentence | The agent gets the whole comment |
| A closed HTML comment | It is removed and the agent gets the rest, as today |
| An unclosed `<!--` that is or may be hidden | The whole comment is skipped, with a warning and an entry in the run's status |

**An unclosed `<!--` is or may be hidden when it:**

- starts a line, after any amount of indentation and any quote, list, task-box or footnote markers;
- follows a closed HTML comment on the same line; or
- is on or below a line that starts with an HTML tag.

**Skipping:**

- The warning shows the comment's author and link, never its text.
- Each comment is warned about once.
- Other comments are still handled. If every new comment is skipped, no agent runs.
- Comments from people whose comments are not accepted are ignored without a warning, as today.
- The factory posts no reply about a skipped comment.
- A genuine request is posted again as a new comment without the unclosed `<!--`.

**Not included:** special treatment of `<!--` in inline code or code blocks, a marker saying that text was removed, the comment length limit, who may post comments, and a way to approve a skipped comment.
