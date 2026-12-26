# Design

## Context

`runChat` in `src/planning/chat.ts` writes harness text straight to a `ChatIO`, with a hard-coded dim code for metadata and an erase code for the working indicator, both tied to `isTTY`. `openTerminalChat` builds the real `ChatIO` on `node:readline`. The Claude Code adapter forwards `text_delta` events and ignores `content_block_start`; the Codex adapter forwards each completed `agent_message`. Nothing marks where a message starts, wraps text or removes control sequences.

## Goals / Non-Goals

**Goals:** a readable, coloured, streaming planning chat, built on two small modules that part 2 can reuse.

**Non-Goals:** the plan approval prompt, progress lines and colours elsewhere (part 2); display width of wide characters; full CommonMark; a new dependency.

## Decisions

### D1. One small style module
`src/terminal/style.ts` exports:

- `colorEnabled(stream: { isTTY?: boolean }, env: NodeJS.ProcessEnv): boolean`, true when `isTTY` is true and `NO_COLOR` is unset or empty.
- `createStyle(color: boolean): Style`. `Style` has `color: boolean` and the functions `user`, `planner`, `success`, `warning`, `failure`, `dim`, `bold`, `italic` and `code`, each `(text: string) => string`. Without colour each returns its input.
- `stripControls(text: string): string`, which removes complete CSI, OSC and other escape sequences, then every C0 and C1 control character and DEL except newline and tab.

SGR codes: `user` 36, `planner` 1 and 35, `success` 32, `warning` 33, `failure` 31, `dim` 2, `bold` 1, `italic` 3, `code` 34 (blue, which has no other meaning). Tests look for the number, not an exact byte string. If `util.styleText` is used, pass `validateStream: false`, because the factory decides itself.

A sequence never crosses a newline. An unterminated one loses its control characters and keeps its text, so a bad sequence cannot swallow a reply.

`CliEnv.stdout` gains optional `columns`, and `CliEnv.stderr` gains optional `isTTY` for part 2. `NO_COLOR` is read from `env.parentEnv ?? process.env`, so tests stay hermetic.

ESLint's `no-control-regex` also checks string literals passed to `RegExp`. Source and tests build such patterns from `String.fromCharCode`, or use string methods.

### D2. A streaming Markdown writer
`src/terminal/markdown.ts` exports:

- `createMarkdownWriter(options: { write(text: string): void; style: Style; indent?: string; columns?: number }): { write(text: string): void; end(): void }`
- `renderMarkdown(text: string, options: { style: Style; indent?: string; columns?: number }): string`, built on the writer.

The writer handles one line at a time. An inline element is held until it closes; if the line ends first, it is printed as written. Openers need a non-space after them, and `_` inside a word is not a marker. `end()` flushes what is held and adds no newline. A cut-off escape sequence is held to the end of its line at most.

Elements with colour: headings (bold, marks removed), `**bold**`, `*italic*` and `_italic_`, inline code, fenced blocks (code style, fence lines hidden), list items (`-`, `*`, `+` become `•`, numbers kept) and links (text followed by the address in parentheses). `__x__` and nested markers are printed as written. This keeps `__init__` intact and the writer small.

With `columns`, prose wraps between words, the indent counts, and a partial word waits for the next part. Continuation lines of a list item align under its text. Without `columns`, or below 20, nothing wraps and partial words are written at once. A word longer than the line is written whole. Code block lines are indented but never wrapped or interpreted.

Width is counted in code points. The first half of a surrogate pair at the end of a part is always held, even without wrapping, because written alone it becomes a replacement character.

Without colour the source is printed as written, but still stripped, indented and wrapped. Bold and code would otherwise lose their only marking.

Alternative: a Markdown library. Rejected: those available format whole documents, not streams, and would add a dependency for seven elements.

### D3. The chat
`ChatIO` gains optional `style?: Style` (plain when unset) and `columns?: number`, which `openTerminalChat` provides as a getter so that a resize is picked up at the next message. The signature becomes `openTerminalChat(input, output, options?: { style?: Style })`, and it reads `output.columns`. The CLI passes `createStyle(colorEnabled(env.stdout, env.parentEnv ?? process.env))`.

Order of output for a turn: the dim working indicator, erased on a terminal when text arrives; `Planner`; the indented reply; a blank line; the indented metadata line; a blank line; and then `You> `. After the user's non-empty line, `runChat` writes one line break. Error text goes through `stripControls` and `style.failure`.

`runChat` drops blank lines at the start of a message and holds line breaks at its end until more text arrives, so the blank lines are always its own.

Erasing the indicator uses a cursor code. It depends on `isTTY`, as today. `NO_COLOR` on a terminal turns off colour, not this erase.

For typed text, the readline prompt opens the user colour and leaves it open, so readline's echo carries it. The colour is reset when the line is read, when the reader closes and on Ctrl-C. Readline ignores escape codes when it measures the prompt. The returned line is unstyled.

### D4. Message boundaries
`chatTurn` gains an optional third argument, `onMessage?: () => void`, called when an assistant text message starts, before its text. Claude Code calls it on a `content_block_start` stream event whose block type is `text`. Codex calls it before each completed `agent_message` with text. Neither calls it after an abort. `runChat` ends the current writer and starts a new one, and writes the blank line only when the new message's text arrives, so an empty message leaves no gap.

## Risks / Trade-offs

- **Held text appears late.** An unclosed `*` holds the rest of its line. The hold always ends with the line.
- **Wide characters can overflow a line.** CJK and emoji count as one column, so the terminal may wrap them itself.
- **Text typed while a turn runs** is echoed by readline without the user colour, as today.

## Risk

low: it changes how the planning chat looks and adds one optional adapter callback. No stored data, approval, permission or CI behaviour changes.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license: `npm run license:check`
- deps: `npm run deps:check`
- specs: `openspec validate --specs --strict`

## Setup

- install: `npm ci`

## Assumptions

- The user confirmed the seven elements and how they look, dropped blank lines, omitted empty label and metadata, the end-of-line limit for unfinished escape sequences, and holding half a surrogate pair.
- A whitespace-only input line shows the prompt again without the extra line break.
- A tab counts as one code point when wrapping.
- `FORCE_COLOR` is ignored.
- Only fences of three or more backticks are code blocks. Tildes and indented code are ordinary text.
- `/done` is a non-empty line, so a line break follows it too. Ctrl-D keeps the single newline it writes today.
- When output is not a terminal the input is not echoed, so the line break only ends the prompt line.
- A failed turn still shows the metadata it reported, before the error, as today.
