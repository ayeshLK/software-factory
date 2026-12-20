# Design

## Context

- Configuration is one JSON file per project, `.factory/config.json`, loaded by `loadConfig(file)` and validated by `ConfigSchema` (`roles` and `policy` are required, everything else has defaults). The CLI resolves it as `--config` or `<repo>/.factory/config.json`. The file is read from the user's checkout, never from a run's worktree.
- Prompts already have two levels: user (`$XDG_CONFIG_HOME/software-factory/prompts`, default `~/.config/...`) and project (`.factory/prompts`, configurable with `risk.promptDir`), with project over user. Run state lives in `<repo>/.git/factory`, and run worktrees under `$XDG_DATA_HOME/software-factory/worktrees`.
- The plan gate is mandatory whatever the policy says, shipping stops at a pull request, and changes to the configuration file or the prompt directory made by a run are high risk by default.
- Factory's `droid` CLI uses `~/.factory/` (settings, `mcp.json`, hooks) and a project `.factory/` folder, and keeps custom model providers in `~/.factory/config.json`, the same path this change would otherwise use. Nothing here is published yet.

## Goals / Non-Goals

**Goals:**
- Settings that belong to the person are written once, at user level, and every repository inherits them.
- One rule for both configuration and prompts: user, then project, project last.
- No clash with another tool's folder, and a clean layout before the first release.
- A cloned repository that loosens the user's safety settings is visible to the human at the plan gate.

**Non-Goals:**
- Moving run worktrees or run state, other configuration formats, a "tighten-only" merge, a system-wide (all users) level, and migrating the unpublished prototype's `.factory/` folders.

## Decisions

**1. Directory name `.software-factory`, at both levels.** Alternatives: `~/.factory` (collides with `droid`, including `config.json`), `~/.config/software-factory` (XDG; fine, but the project folder would not mirror it), and renaming only the user level (leaves the project folder shared with another tool and the two levels unlike). Renaming both keeps the mirror (`~/.software-factory/{config.json,prompts}` and `<repo>/.software-factory/{config.json,prompts}`) and costs 11 files now but would be a breaking change after release.

**2. `SOFTWARE_FACTORY_HOME` relocates the user directory.** It makes tests hermetic, lets people who prefer XDG point elsewhere, and is not passed to agents (the harness environment allow-list is unchanged).

**3. Resolution returns the layers, not just the result.** A resolver reads the user file and the project file (or the `--config` file in place of the project file), merges them, validates the merged object once with the existing schema, and returns the effective configuration plus the layers it read. To name the file a problem comes from, it looks up which layer sets the setting at the problem's path (the project layer first, then the user layer), and falls back to the file that sets the surrounding section. A setting no file sets is reported as required and the message says where configuration can go. Alternative: validate each file on its own as a partial schema (rejected: it needs partial versions of every section schema that could drift from the real one).

**4. Merge by section, roles by role, lists replace.** Objects merge key by key (so `roles` merges per role and `budgets` per field), arrays and scalars replace. A list that merged by union would make it impossible for a project to remove a sensitive path it knows is irrelevant; the loosening notice (below) is the guard instead.

**5. The project always wins, and loosening is visible, not forbidden.** Alternatives: tighten-only (rejected: it needs a definition of "stricter" per field, turns list overrides into unions, and the plan gate is always human and shipping stops at a pull request, so a loosened project can only skip the optional extra approvals and raise limits), or a user switch that disables project policy (rejected: more configuration to explain). The resolver compares the project layer with the user layer only for sections the user file sets and lists: an approval action that is less strict (auto below human review below human review plus reviewer), a larger call, retry or time budget, a higher risk threshold, and sensitive-path patterns present in the user list but absent from the project's. The result is shown at the plan gate and recorded in the trace in the same way as a replaced role prompt. If the user file does not set a section, nothing is compared.

**6. `--config <file>` replaces the project file only.** The user file still applies underneath, so a personal binding survives a one-off config. Explicit paths are resolved relative to the repository as before.

**7. Same folder, one layer.** If the user directory and the project's `.software-factory` resolve to the same real path (a repository at the home directory), the file is read once and nothing is reported against itself.

**8. Legacy paths are not read, with a hint.** No fallback to `.factory/` or `~/.config/software-factory/prompts`: a silent fallback would keep reading a folder that belongs to another tool. When no configuration is found and `.factory/config.json` exists, the error says the folder is now `.software-factory`.

**9. Defaults that name the folder move with it.** `risk.promptDir` defaults to `.software-factory/prompts` and the default sensitive path becomes `.software-factory/config*`, so the existing high-risk rules keep protecting the same things. Run state in `.git/factory` is not renamed (inside `.git`, no clash).

**10. `--user` belongs to `init`.** The undocumented `prompts show --user <dir>` and `--project <dir>` overrides (a debugging aid, used by no test or document) are renamed `--user-dir` and `--project-dir`, so `--user` can be the boolean that selects the user starter in `init`.

## Risks / Trade-offs

- **A cloned repository can loosen the user's settings** → shown at the plan gate and in the trace; the plan gate itself cannot be switched off by any configuration.
- **A silent loss of the old folder for prototype users** → the legacy hint in the error; a one-time move of the folder.
- **Attributing an error to a file is by lookup, not by validating each file separately** → the schema stays the single source of truth, and an unattributable problem still gets the "where configuration can go" hint.
- **`~` as a repository** → handled by decision 7 and covered by a test.
