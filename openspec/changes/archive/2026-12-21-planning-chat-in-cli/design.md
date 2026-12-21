## Context

Interactive planning calls `adapter.runInteractive` (`src/harness/claude.ts`, `src/harness/codex.ts`), which launches the harness's TUI with inherited stdio through `runInteractive` in `src/platform/index.ts`. `runPlanning` (`src/planning/run.ts`) runs one step per attempt and then the gates (plan-dir-only, plan exists, plan valid, purpose). On a gate failure it starts a new attempt with the problems as feedback. Headless steps already use the non-interactive modes: `claude -p --output-format json` and `codex exec --json` with `exec resume <id>`. `runCommand` already streams stdout lines (`onStdoutLine`) but cannot be aborted. Mode resolution (interactive/headless, no-terminal fallback) lives in `src/cli.ts` and `src/orchestrator/drive.ts`, and this change does not touch it.

## Goals / Non-Goals

**Goals**
- The planning conversation runs inside the factory's own terminal I/O, with the agent's text streamed in.
- Both harnesses are supported, using per-turn non-interactive calls that resume one session.
- The native TUI stays available as an opt-in.

**Non-Goals**
- Streaming coder and reviewer activity.
- Showing tool calls, markdown rendering, a full-screen UI.
- Changing headless planning, the plan contract, approvals or budgets.

## Decisions

1. **New adapter method `chatTurn`.** `HarnessAdapter` gains an optional `chatTurn(request, onText)`. It runs one non-interactive turn and calls `onText` with each piece of message text as it streams, then returns a `StepResult` that includes the session ref, tokens and cost.
   - Claude: `claude -p --output-format stream-json --verbose --include-partial-messages` with the same `--model`, `--allowedTools`, `--append-system-prompt`, and `--session-id` on the first turn or `--resume <id>` afterwards. Text deltas are taken from `stream_event` / `content_block_delta` text events. The final `result` event gives the cost, usage and `session_id`. Tool-use and tool-result events are ignored.
   - Codex: the first turn runs `codex exec --sandbox <mode> --json`, and later turns run `codex exec resume <thread_id> --json`. Codex emits whole `agent_message` items, not token deltas, so each completed message item is emitted as one chunk. Codex reports tokens but no cost.
   - The parsing reuses the existing headless event handling, so it is shared rather than duplicated.
2. **Aborting a running command.** `runCommand` in `src/platform` gains an optional `signal: AbortSignal`. On abort it stops the process group the same way the timeout does and reports the command as aborted. Spawning stays inside `src/platform`, as ESLint enforces.
3. **Chat terminal module.** A new `src/planning/chat.ts` holds the loop. It reads lines through an injected `ChatIO` (an input line source, an output writer, and an interrupt signal), so tests drive it with scripted input and no TTY. The real `ChatIO` uses `node:readline` on stdin/stdout and maps SIGINT to the abort signal while a turn runs.
   - The working indicator is a single status line, cleared when the first text arrives.
   - The metadata line is dimmed with ANSI only when output is a TTY. The format is `· 1,204 in / 380 out · $0.0123`, with missing parts left out.
   - `/done` and end of input end the loop, and empty lines are skipped.
4. **Gate feedback in the same session.** In chat mode, `runPlanning` keeps one session across attempts. After `/done`, it runs the existing gates. On failure with retries left, it sends `The plan checks failed:\n<problems>` as the next turn, shows the reply, and resumes the chat loop, so the user sees and can steer the fix. The attempt count and the retry limit are unchanged. Headless and native paths keep their current behaviour.
5. **Budget accounting.** The whole chat is one planner step, as an interactive session is today. Turns are not charged as separate calls.
6. **Configuration and flag.** `planning.ui: z.enum(["chat","native"]).default("chat")` sits in the existing `planning` section, merged field by field and documented in `docs/configuration.md`, which `test/docs.test.ts` enforces. `run --planning-ui chat|native` overrides it. The resolved UI is stored on the run (`planningUi`), so `resume`/`approve` re-plans use the same UI.
7. **Prompt.** `coreLayer` takes the UI in its context. `INTERACTIVE` keeps its discovery rules but ends differently: for `chat` it says the conversation is plain text (no interactive question tools) and tells the planner to ask the user to type `/done` when the plan files are ready; for `native` it keeps the current "they can exit the session" ending. The rules stay in the non-overridable core layer.
8. **Trace.** The `plan.step` event gains `data: { ui, turns }`, and each turn appends a `plan.turn` event with `{ turn, tokens, costUsd, durationMs }`. These are metadata only, with no text. The session ref is recorded once it is known, as today.

## Risks / Trade-offs

- Harness stream formats can change between CLI versions. To limit this, parsing tolerates unknown events, and the existing adapter tests use recorded fixtures for the stream formats. If parsing fails, the turn fails visibly and does not hang.
- Codex shows whole messages, not word-by-word streaming. This is acceptable for this change.
- Without the TUI, Claude Code's interactive tools such as AskUserQuestion are not available. The chat prompt tells the planner to ask in plain text.
- This changes the default interactive experience. `native` keeps the old path for anyone who prefers it.

## Risk

high: changes the non-overridable core planner prompt, which the prompt-layering spec classes as high risk, and the default behaviour of the public `run` command. Data, auth, migrations and CI workflows are not touched.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license headers: `npm run license:check`
- dependency licenses: `npm run deps:check`
- specs: `openspec validate --specs --strict`

## Assumptions

- The installed CLIs support per-turn non-interactive resume with streamed JSON: Claude Code `-p --resume --output-format stream-json` (2.1.353) and `codex exec resume <id> --json` (0.177.4). The exact flags are confirmed against each CLI's `--help` during implementation, not from memory.
- Tool permissions are unchanged. Claude Code keeps the `plan-write` allow-list and Codex keeps the sandbox mode, and there are no permission prompts in the chat.
- A resumed Codex thread keeps its original sandbox, as the headless resume already relies on.
- "Messages only" means assistant text. Tool calls, tool results and thinking are not shown.
- The per-turn metadata line is nice-to-have. Values a harness does not report are left out instead of shown as zero.
- `/done` is matched after trimming, case-sensitively, as a whole line. Any other text starting with `/` is sent to the planner as a normal message.
- Ctrl-C outside a running turn (at the prompt) behaves like Ctrl-C today: it ends the factory process, and the run stays in `planning` to be resumed.
- Interactive remains the default planning mode with a terminal attached, `--headless` opts out, and the no-terminal fallback is unchanged. Existing tests for these scenarios must keep passing.
- The whole chat counts as one planner step, and budgets are charged as today.
- Tests drive the chat with scripted input and fake harness binaries. No real harness, TTY or network is used.
- README, `docs/configuration.md` and `docs/first-run.md` are updated. `CHANGELOG.md` is left to release-please.
