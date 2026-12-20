# Harness notes

Findings from the group 2 spikes, verified on 2026-12-20 against Claude Code 2.1.353 and codex-cli 0.177.4. Re-run `npx tsx scripts/spikes/claude-session.ts` and `npx tsx scripts/spikes/codex-session.ts` after upgrading either CLI (each makes one or two tiny real calls). Session formats are not a public contract; treat everything below as "observed", and record the CLI version in every trace event.

## Claude Code (`claude -p`)

| Need | Mechanism |
|---|---|
| Non-interactive run | `-p` with the prompt on stdin (verified; avoids argument-length limits) |
| Choose the session id up front | `--session-id <uuid>`; the JSON result echoes the same `session_id` |
| Machine-readable result | `--output-format json`: `result`, `session_id`, `total_cost_usd`, `usage`, `num_turns`, `is_error`, `permission_denials`, `duration_ms` |
| Model | `--model <alias or id>`; aliases such as `opus`, `sonnet`, `haiku` work, or a full ID such as `claude-opus-5-5` |
| Role privilege | `--allowedTools "Read,Glob,Grep"`; tools outside the list are denied in `-p` mode (a write attempt with only `Read` allowed produced `permission_denials: [Write, Bash]` and no file). `--disallowedTools` and `--permission-mode` also exist |
| System prompt | `--append-system-prompt` (keeps Claude Code's own prompt); `--system-prompt` replaces it |
| Budget | `--max-budget-usd` |
| Resume a session | `--resume <session-id>` |
| No session on disk | `--no-session-persistence` (then `session_ref` must be null) |
| Session log | `~/.claude/projects/<cwd with every non-alphanumeric char replaced by "-">/<session-id>.jsonl` (cwd must be the resolved real path) |

Implications: cost and token usage come straight from the result; the session id can be recorded before the call starts.

## Codex (`codex exec`)

| Need | Mechanism |
|---|---|
| Non-interactive run | `codex exec [PROMPT]`; `-` or piped stdin supplies the prompt |
| Event stream | `--json` prints JSONL events; the first event `thread.started` carries `thread_id` |
| Session id | Only known after the call starts (from `thread.started`); it cannot be chosen up front |
| Final message | `-o <file>` writes the last agent message |
| Model | `-m <model>` with the full ID from the official docs, e.g. `gpt-6.2-sol` (verified working; bare `sol` is rejected). A model the account does not support fails the turn (`turn.failed`), so validate the configured model with a cheap call at startup |
| Role privilege | `--sandbox read-only` (a write attempt failed, no file) or `--sandbox workspace-write` (write succeeded) |
| Plain folders | `--skip-git-repo-check` |
| System prompt | No flag; prepend role text to the prompt (or use project instructions files) |
| Usage | `turn.completed` carries token counts; there is no cost field, so cost must be estimated from tokens or left null |
| Resume | `codex exec resume <id>` / `--last`. It has no `--sandbox` flag, so a resumed thread keeps its original sandbox: only resume within the same role and privilege |
| Session log | `~/.codex/sessions/YYYY/MM/DD/rollout-<timestamp>-<thread_id>.jsonl` |
| Approvals | `exec` rejects approval requests instead of prompting, so a role never blocks on a human |

Implications:
- Claude pre-assigns ids; Codex adapters must parse `thread.started` and persist the id immediately, so a crash after start still leaves a reference. A crash before `thread.started` leaves `session_ref: null`.
- Adapter result type needs `cost: number | null` and `tokens` as separate optional fields.
- Codex MCP servers configured on the machine can print warnings on startup; the adapter must ignore non-JSON lines.
- Codex's config may leave approval settings that print warnings in `exec`; the factory should not depend on them.

## Where agents can write (found in the first real run)

- **Claude Code refuses writes to anything under `.git/`**, with `Write` or `Bash`, even when the tool is allowed ("requested permissions to edit ... which is a sensitive file"). A worktree or working directory inside `.git/` is unusable. Keep agent working directories outside it.
- Claude Code also refuses some multi-line shell constructs (heredocs with `$`/backtick substitution) in `-p` mode with an allow-list; agents work around this with the `Write` tool, so `Write` and `Edit` must stay allowed for roles that write files.

