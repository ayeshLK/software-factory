## Why

Interactive planning currently hands the terminal to the native Claude Code or Codex app. The user never asked to open that app, and afterwards they have to know to quit it before the run can continue. This handoff makes the run feel broken. The factory should own the conversation instead: it shows the agent's replies in its own output and reads the user's answers at its own prompt, so the whole run feels like one tool.

## What Changes

- New default interface for interactive planning: a **line-based chat inside the factory CLI**.
  - Each user message is sent as one non-interactive harness turn that resumes the same session (Claude Code `-p --resume` with streamed JSON output; Codex `exec resume --json`).
  - The agent's reply text is streamed to the factory's output as it arrives, with a "planner is working…" indicator while a turn runs.
  - After each reply, one dimmed line shows the turn's tokens and cost when the harness reports them. Tool activity is not shown.
- The user ends the conversation with `/done` or Ctrl-D. The factory then runs its existing plan gates. If a gate fails, the problems are sent back to the planner in the same conversation, which continues within the existing retry limit.
- New setting `planning.ui` (`"chat"` default, `"native"`) and a `run` flag `--planning-ui chat|native`; the flag overrides the setting. `native` keeps today's full-screen handoff unchanged.
- The core interactive planner prompt now describes a text-only chat: ask questions in plain text, and when the plan is ready, tell the user to type `/done` instead of exiting a session.
- Trace: planning events record the planning UI, the number of turns, and tokens and cost per turn. They hold metadata only and never message content.
- Unchanged and protected by tests: interactive planning stays the default when a terminal is attached, `--headless` or `planning.mode: "headless"` opts out, and runs without a terminal fall back to headless.

## Requirements Brief

**Type:** improvement, to interactive planning in `run`.

**Problem:** Interactive planning hands the terminal to the native Claude Code or Codex app. The user did not ask for it, and afterwards has to know to exit it before the run continues.

**Outcome:** The whole planning conversation happens without leaving `software-factory`. The agent's messages appear in the factory's output, the user types replies at a factory prompt, and no other program takes over the terminal.

**In scope**
1. Chat UI as the default for interactive planning on both harnesses. Each user message is one non-interactive harness turn that resumes the same session (`claude -p --resume`, `codex exec resume`). Reply text is streamed into the factory's output, with a "planner is working…" indicator while a turn runs.
2. Messages only, with no tool activity shown. After each reply, one dimmed line shows the turn's tokens and, when reported, its cost. Values a harness does not report are left out.
3. `/done` or Ctrl-D ends the conversation, and the factory runs its usual plan gates (plan directory only, plan validates, purpose present). Failures go back to the planner in the same conversation, within the existing retry limit. When the gates pass, the run continues to plan approval as today.
4. The native app stays available as an option: `planning.ui: "chat" | "native"` (default `"chat"`), overridden by `run --planning-ui chat|native`. `native` gives exactly today's behaviour.
5. Core planner prompt updated for a text-only chat: ask questions in plain text, and when the plan is ready, tell the user to type `/done`.

**Expected behaviour and edge cases**
- Interactive stays the default (unchanged, protected by tests): with a terminal, `run` plans interactively, now in the chat UI. `--headless` or `planning.mode: "headless"` opts out, `--interactive` overrides a headless config, and `--interactive --headless` is a usage error.
- An empty input line is ignored and no turn is sent.
- Ctrl-C during a turn stops the harness process. The planning step then fails the same way a native session that exits with an error fails today, so the run stops and can be resumed or rejected.
- A turn that fails (harness error or timeout) shows the error, and the planning step fails as today. There are no silent retries.
- No terminal: fall back to headless exactly as today. Headless planning is unchanged.
- The trace records metadata only: planning UI, number of turns, tokens and cost per turn, and the session reference. It never records message content.
- The whole conversation counts as one planner step for budgets, as an interactive session does today.

**Out of scope:** live streaming from the coder and reviewer steps (a possible follow-up); showing tool calls; rich markdown; a full-screen interface; changes to headless planning, approvals or the plan contract.

**Assumptions:** the installed CLIs support resuming a session per turn in non-interactive mode (verified with Claude Code 2.1.353 and codex-cli 0.177.4). Tool permissions are unchanged (Claude Code allow-list, Codex sandbox), with no permission prompts during the chat. Changing the core prompt makes this a high-risk change.

Confirmed by the user on 2026-12-21.

## Impact

- Code: `src/harness/claude.ts` and `src/harness/codex.ts` (streaming chat turns), `src/harness/types.ts`, `src/platform/index.ts` (abort support for a running command), `src/planning/run.ts` (chat loop and in-conversation gate feedback), a new chat terminal module under `src/planning/`, `src/orchestrator/drive.ts`, `src/cli.ts` (`--planning-ui`, help text), `src/schemas/config.ts` (`planning.ui`), `src/prompts/core.ts` (interactive planner rules).
- Docs: `README.md`, `docs/configuration.md` (`planning.ui`), `docs/first-run.md` where it describes the handoff.
- Specs: `planning` (modified and added requirements) and `run-trace` (planning chat metadata).
- Public CLI behaviour: the default interactive planning experience changes. The old behaviour stays available through `native`.
- No new dependencies.
