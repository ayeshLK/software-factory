# Tasks

## 1. The role

- [ ] 1.1 Register the `publisher` role (read-only, no writes) in `src/roles/registry.ts`, add `publisher` to `AgentRole`, add an optional `roles.publisher` binding that defaults to the reviewer's, and add `pullRequest.titlePattern` (a regex that must compile) to `src/schemas/config.ts`. Verify with tests for the "Role set", "Publisher cannot write", "Default binding" and "Project binding" scenarios.
- [ ] 1.2 Add the `publisher` prompt key with its core rule in `src/prompts/core.ts` and the role layer `assets/prompts/publisher.md`. Verify with prompt tests that the rule is in the core layer and cannot be replaced by a prompt file.

## 2. Draft, validate, fall back

- [ ] 2.1 Add `src/workspace/pr-text.ts` with `validatePullRequestText` and `draftPullRequestText` (one retry with the problem named, then the `chore: <plan name>` fallback). Verify with tests for the "Invalid title is sent back once", "Breaking-change marker", "Title pattern" and "Publisher fails" scenarios.
- [ ] 2.2 Let `ship()` take the drafted text and keep the factory-written facts after it, and have `shipGate` draft before asking, record the `pr-text` event, and show the title and description start in the ship request. Verify with tests for the "Draft follows the repository", "Facts are not the model's", "Trace holds metadata only", "Person sees the title" and "Text does not change policy" scenarios.
- [ ] 2.3 Give the archive pull request the fixed title in `src/orchestrator/archive-plan.ts`. Verify with a test for the "Archive title" scenario that also passes both titles to this repository's own title check.

## 3. Documentation and finish

- [ ] 3.1 Document the publisher role, `roles.publisher`, `pullRequest.titlePattern`, the fallback and the archive title in `docs/configuration.md` and the README role list. Verify `test/docs.test.ts` passes.
- [ ] 3.2 Run `npm run ci` and `openspec validate --specs --strict`, and confirm both pass. (verify-only)

## Workflow follow-up

- Archive the change after the pull request is merged.
