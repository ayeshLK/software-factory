## 1. Plan

- [ ] 1.1 Parse and validate the `## Red check` section, show it at the plan gate and pin it in the run
- [ ] 1.2 Tell the planner about the section

## 2. Red check

- [ ] 2.1 Run the pinned command per task test file at all three red check sites, with shell quoting and `classifyRed`
- [ ] 2.2 Confirm with a green run after verification, and fall back to the full red check when it fails

## 3. Project and docs

- [ ] 3.1 Time one test file against the full suite; document how to run one test file in `AGENTS.md` (with any build step), and update the README
- [ ] 3.2 `npm run ci`, `openspec validate --specs --strict`
