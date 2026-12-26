# Style the planning chat

## Why

In the planning chat, the person's text, the planner's replies, the turn metadata and errors all look alike, and replies show raw Markdown. A long planning conversation is hard to scan. Clear layout, a few colours and readable Markdown make it easy to see who said what, while the reply still streams.

## Requirements Brief

**Type:** improvement. Part 1 of 2. Confirmed by the user on 2026-12-26.

**Outcome:** people using the planning chat can easily tell their own text, the planner's replies, metadata and errors apart, and Markdown is readable as it streams.

**In scope**

- A style module, `src/terminal/style.ts`, and the optional `CliEnv` fields. Colour needs a terminal and an unset or empty `NO_COLOR`.
- A streaming Markdown writer, `src/terminal/markdown.ts`. Control characters are stripped. Without colour the source is printed as written, but still stripped, indented and wrapped.
- Seven Markdown elements with colour: headings, bold, italic, inline code, fenced code blocks, list items and links. Everything else, including `__x__` and markers nested in another element, is printed as written.
- The chat layout, with a two-space indent, on terminals and elsewhere. Typed text is coloured, errors are stripped and use the failure colour, and a resize is picked up at the next message.
- An optional `onMessage` callback in the Claude Code and Codex adapters, so separate messages are separated by one blank line.
- Blank lines at the start and end of a message are dropped. The planner label and the metadata line are left out when there is nothing to show under them.
- An escape sequence that never ends is held to the end of its line at most. The first half of a surrogate pair is held until the second arrives.

**Constraints**

- Wrapping counts code points. Display width of wide characters is out of scope.
- A surrogate pair split between two parts counts once and never changes where a line wraps.
- Without a column count, or below 20 columns, nothing wraps.
- Tests pass lint with no new ESLint exemption and no control characters in regular expression literals.

**Out of scope:** the plan approval prompt, progress lines and colours in other output (part 2); new dependencies; changes to native or headless planning.

## What Changes

- Add a small style module that decides on colour, applies it, and removes terminal control sequences from text.
- Add a streaming Markdown writer that styles, indents and wraps text as it arrives.
- Lay out each planning chat turn with a planner label, an indented reply, a dim metadata line and a coloured user prompt.
- Let the harness adapters report where an assistant message starts.
- Relax "Reply streamed as it arrives": text is written as it arrives, except for what the writer must hold to wrap or style it.

## Capabilities

### New Capabilities

- `terminal-output`: how the CLI decides on colour, cleans text from a harness, and renders streamed Markdown.

### Modified Capabilities

- `planning`: the layout, colours and message boundaries of the planning chat, and what "streamed as it arrives" means.

## Impact

- New: `src/terminal/style.ts`, `src/terminal/markdown.ts`.
- Changed: `src/planning/chat.ts`, `src/planning/terminal-chat.ts`, `src/harness/types.ts`, `src/harness/claude.ts`, `src/harness/codex.ts`, `src/cli.ts`, `README.md`.
- No new dependency, no configuration change. Adapters without the new callback keep working.
