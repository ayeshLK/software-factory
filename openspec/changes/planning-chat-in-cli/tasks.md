## 1. Foundations

- [x] 1.1 Add an optional `signal: AbortSignal` to `runCommand` in `src/platform` that stops the process group on abort and reports the abort in the result; verified by a platform test that aborts a long-running `sh` command and asserts it stops promptly and is reported as aborted (depends: none)
- [x] 1.2 Add `planning.ui` (`"chat"` | `"native"`, default `"chat"`) to the `planning` config section, merged field by field, and document it in `docs/configuration.md`; verified by config tests for the default, a valid value and an invalid value naming `planning.ui`, and by `test/docs.test.ts` passing (depends: none)

## 2. Harness chat turns

- [x] 2.1 Add an optional `chatTurn(request, onText)` to `HarnessAdapter` and implement it for Claude Code (`-p --output-format stream-json` with partial messages, `--session-id` first and `--resume` after, same allow-list and system prompt), streaming text deltas, ignoring tool events, and returning the session ref, tokens and cost, with abort support; verified by adapter tests against a fake `claude` binary that emits recorded stream-json lines, asserting the arguments of the first and resumed turns, the order of streamed chunks, that tool text is excluded, and the returned metadata (depends: 1.1)
- [x] 2.2 Implement `chatTurn` for Codex (`exec --sandbox ... --json` first, `exec resume <thread_id> --json` after), emitting each completed agent message as a chunk and returning the thread ref and tokens with no cost; verified by adapter tests against a fake `codex` binary asserting the arguments of the first and resumed turns, the emitted chunks and the metadata (depends: 1.1)

## 3. Chat loop and planning

- [x] 3.1 Add `src/planning/chat.ts`: a chat loop over an injected `ChatIO` that sends each non-empty line as a turn, streams reply text, shows a working indicator, prints the per-turn metadata line (leaving out unreported values), ends on `/done` or end of input, and on interrupt aborts the running turn and fails; verified by unit tests with scripted input and a fake adapter for the empty-line, streaming, metadata-with-cost, metadata-without-cost, `/done`, end-of-input, turn-failure and interrupt scenarios (depends: 2.1, 2.2)
- [x] 3.2 Use the chat loop in `runPlanning` when the mode is interactive and the UI is chat: keep one session across attempts, run the existing gates after the chat ends, send gate problems back as the next turn while retries remain, and record `plan.step` with `{ui, turns}` and one `plan.turn` metadata event per turn without any message text; verified by planning-run tests for done-with-valid-plan, gate-failure-continues, retries-exhausted and turn-failure, plus a trace test asserting that a marker string typed by the user appears in no event (depends: 3.1)

## 4. Wiring, prompt and docs

- [ ] 4.1 Add `--planning-ui chat|native` to `run` (usage error naming the flag for other values), resolve flag > `planning.ui` > `chat`, store it on the run for re-planning, pass it through `drive.ts` to planning, add a real terminal `ChatIO` (readline plus SIGINT during a turn), and update the help text; verified by CLI tests for the default UI, native by config, flag overrides config, an invalid flag value, headless unaffected, and the existing planning-mode tests passing unchanged (depends: 1.2, 3.2)
- [ ] 4.2 Make the core interactive planner rules depend on the UI: chat says the conversation is text only, questions are asked in plain text, and the planner should tell the user to type `/done`; native keeps the "exit the session" ending; and make `prompts show planner` accept the UI; verified by prompt tests for the chat and native scenarios, with the existing discovery and elicitation prompt tests passing (depends: none)
- [ ] 4.3 Update `README.md` and `docs/first-run.md` to describe the in-CLI planning chat, `/done`, and `--planning-ui native`; verified by `test/docs.test.ts` and a full `npm run ci` passing (depends: 4.1, 4.2)
