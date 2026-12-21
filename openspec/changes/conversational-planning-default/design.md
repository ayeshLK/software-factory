## Context

Planning mode is chosen in `src/cli.ts` (`values.interactive ? "interactive" : "headless"`) and stored on the run (`planningMode`), defaulting to headless in `src/orchestrator/drive.ts`. Interactive planning hands the terminal to the harness CLI (`runInteractive` with inherited stdio), in the same session that writes the plan. The planner's interactive rules live in the core layer (`INTERACTIVE` in `src/prompts/core.ts`) and currently ask for as few questions as possible; the role prompts in `assets/prompts/planner.*.md` say nothing about eliciting requirements.

## Goals / Non-Goals

**Goals**
- Conversational, discovery-first planning is the default for `run`.
- The planner draws requirements out of the user with type-aware techniques and proactive suggestions, and writes nothing until the user confirms a brief.
- Runs without a terminal (CI, scripts, the test suite) keep working.

**Non-Goals**
- The factory running the conversation itself in its own terminal loop (per-turn `claude -p --resume`), with a factory-owned brief confirmation prompt. That is a planned follow-up change.
- Changing how the harness session is launched, the planner's privileges or the plan gates.

## Decisions

1. **Same session, discovery then planning.** The conversation and the spec writing stay in one harness session (today's terminal handover). The "write nothing under `openspec/` before the user confirms the brief" rule is a prompt rule; the existing plan-dir-only gate still bounds what the planner can write. Enforcing confirmation in the factory needs the factory-owned conversation loop, deferred to the follow-up.
2. **Rules in the core layer, techniques in the role layer.** Conversation-first, classification, the brief and confirm-before-writing go into the core layer, so overrides cannot remove them (consistent with "plans need human approval"). Type-specific questions and techniques go into `assets/prompts/planner.builtin.md` and `planner.openspec.md`, so projects can extend them with appended prompts. The old "only ask about material things" limit is dropped from the core layer; asking one or a few related questions per turn and always offering a recommended default stays.
3. **Mode resolution.** Precedence: `--interactive`/`--headless` flag, then `planning.mode` config, then default `interactive`. If the resolved mode is interactive and no terminal is attached: when it came from the `--interactive` flag it is a usage error (exit 2, no run created); otherwise it falls back to headless with a printed notice and a `plan.mode` trace event `{requested, used, reason: "no-terminal"}` (metadata only).
4. **Terminal detection is injected.** `CliEnv` gains an optional `terminal?: boolean`; the real entry point passes `process.stdin.isTTY && process.stdout.isTTY`. Tests leave it unset, which means "no terminal", so the existing CLI tests keep exercising headless planning unchanged. `DriveDeps` carries the same flag so a re-plan on `resume`/`approve` applies the same fallback.
5. **Brief stored in the proposal.** An optional `## Requirements Brief` section in `proposal.md` (valid under OpenSpec, which ignores extra proposal sections). `parsePlanDir` reads it into an optional `brief` on the Plan; the plan-gate summary prints it after the purpose. Headless plans write the brief with a note that it is assumed, not confirmed.
6. **Config section.** New `planning` section with `mode: z.enum(["interactive","headless"]).default("interactive")`, merged by section like the others and documented in the configuration reference (the docs test requires every setting to be documented).

## Risks / Trade-offs

- Changing the default changes the public CLI behaviour; mitigated by the no-terminal fallback and `--headless`.
- Confirm-before-writing is enforced by prompt only in this change; a model could write early. The plan gate (human approval) still applies to every plan, and the follow-up change moves confirmation into the factory.
- Longer planning conversations cost more planner calls; budgets still apply to headless calls, and interactive sessions are user-paced.

## Risk

high — changes the default behaviour of the public `run` command and the non-overridable core prompt layer; no data, auth or CI workflow changes, and runs without a terminal keep working through the fallback.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license headers: `npm run license:check`
- dependency licenses: `npm run deps:check`
- specs: `openspec validate --specs --strict`

## Assumptions

- "Default mode for software-factory" means the default for the `run` command; `resume` and `approve` reuse the run's stored planning mode, subject to the same no-terminal fallback.
- A terminal is "attached" when both stdin and stdout are TTYs.
- `--interactive` is kept (not deprecated) as the way to force conversational planning and override `planning.mode: "headless"`.
- A configured `planning.mode: "interactive"` without a terminal falls back to headless like the default; only the explicit `--interactive` flag is strict.
- The fallback notice goes to the run's normal output stream, and the trace event carries no request text.
- Type-aware elicitation and proactive suggestions are expressed as prompt guidance; the factory does not validate the conversation's content.
- The requirements brief section is optional so existing plans, headless plans and fixture plans stay valid.
- Both planners (OpenSpec and built-in) get the same discovery rules and elicitation guidance.
- Codex and Claude interactive sessions keep today's launch mechanism; no harness adapter changes are needed.
- README and the first-run docs are updated to describe the new default and `--headless`; `CHANGELOG.md` is left to release-please.
