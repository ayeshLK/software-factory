## Risk

low. It removes text from one command's output; nothing is stored differently and no gate changes.

## Context

`summarize` in `src/cli.ts` prints the closing message of `run`, `resume` and `approve`, including the kept coder step. The control plane starts `resume --no-prompt` in the background with its output appended to `dashboard-resume.log`.

## Goals / Non-Goals

**Goals:** no second stored copy of the coder's text from a dashboard approval.

**Non-Goals:** cleaning logs already written; changing what `status`, the watcher or the dashboard panel show (a watcher's output is read in a terminal); the judge's and reviewer's words in the stop reason.

## Decisions

- **Decide on `--no-prompt`, not on who started it.** It is what the dashboard passes, and it marks output that nobody is there to read. A person who types it gets the pointer and runs `status`. A hidden flag for the dashboard was the alternative; it adds a surface for a rare case.
- **Keep the label line, replace only the text.** The label holds no coder text and names the file. An empty reply or a missing file is reported as before.

## Risks / Trade-offs

- A person scripting `resume --no-prompt` no longer sees the text in the output → the pointer names the command that shows it.

## Verification

- ci: `npm run ci`
