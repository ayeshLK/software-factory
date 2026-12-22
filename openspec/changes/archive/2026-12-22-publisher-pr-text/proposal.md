# Proposal

## Why

Pull requests the factory opens carry a hard-coded title, `factory: <plan name>` (and `factory: archive plan <change>`). Repositories that enforce conventional commit titles reject it, so a person renames every factory PR by hand (PRs 23 and 24 failed the title check this way). The convention is already written down in the repository (`AGENTS.md`, `CONTRIBUTING.md`, a PR template), and a factory-side template or setting would be one more copy of it, and useless to a repository with a different convention.

## What Changes

- A new agent role, `publisher`, read-only, drafts the pull request title and a short description after the final checks pass. It reads the repository's own conventions and replies with JSON.
- The factory validates the draft with deterministic rules, retries once with the problem named, and falls back to `chore: <plan name>` if the step fails or stays invalid. An optional `pullRequest.titlePattern` lets a repository make its rule strict.
- The factory keeps everything that acts: it alone pushes the branch and creates the pull request. The facts in the description (verification results, effective risk) are always written by the factory, never by the model.
- The ship request shows the proposed title and description to the person who approves shipping.
- The archive pull request keeps a fixed title, `docs(openspec): archive <change>`, and has no agent step.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `role-execution`: the publisher joins the fixed roles.
- `workspace-shipping`: the pull request text comes from the publisher, is validated, and falls back; the archive title is fixed.
- `approval-policy`: the ship request shows the proposed pull request text.

## Impact

- `src/roles/registry.ts`, `src/schemas/config.ts` (`roles.publisher`, `pullRequest.titlePattern`), `src/prompts/core.ts` and `assets/prompts/publisher.md`, a new `src/workspace/pr-text.ts`, `src/approval/ship-gate.ts`, `src/orchestrator/archive-plan.ts`, `src/workspace/ship.ts`, the orchestrator wiring, tests and docs.
- Safety invariants are unchanged: the agent has no credentials and no write access, never pushes, never opens or merges anything.
- No new dependency. Existing configs keep working: `roles.publisher` defaults to the reviewer's binding.
