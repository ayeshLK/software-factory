# Proposal

## Why

All configuration is per project (`.factory/config.json`), so settings that belong to the person, such as which harness and model each role uses, the budgets, and their own redaction patterns, have to be repeated in every repository. Prompts already have a user level, but it lives in a different place (`~/.config/software-factory/prompts`) from where configuration would. The project-level folder name `.factory` is also used by another agent tool (Factory's `droid` keeps `~/.factory/config.json` and a project `.factory/` folder), so reusing it for a user-level directory would make the two tools read and overwrite each other's files. Nothing has been published yet, so this is the cheapest moment to fix the layout.

## What Changes

- **BREAKING (unpublished):** the project folder moves from `.factory/` to `.software-factory/` (`config.json`, `prompts/`), including the default prompt directory and the default sensitive path for the configuration file. A legacy `.factory/config.json` is not read; the factory says where configuration now lives.
- Add a user level: `~/.software-factory/config.json` and `~/.software-factory/prompts/`, with `SOFTWARE_FACTORY_HOME` to relocate it. The user prompt directory moves here from the XDG path.
- Layer configuration as built-in defaults, then the user file, then the project file, with the project always winning. Sections merge by section and roles merge by role; the merged result is validated by the existing schema and an error names the file that caused it. `--config <file>` replaces the project file. When the user directory and the project directory are the same folder (the home directory is a repository), the file is read once.
- Make a project that loosens the user's approval policy, risk settings or budgets visible: it is listed at the plan gate and recorded in the trace, like a replaced role prompt. It is a warning, not a block.
- `init` writes the project starter, and `init --user` writes the user file.
- Out of scope: moving run worktrees out of the XDG data directory, a tighten-only merge rule (rejected: the plan gate is always human and shipping stops at a pull request), a configuration file format other than JSON.

## Capabilities

### New Capabilities
- `layered-configuration`: where configuration lives at user and project level, how the layers merge and which wins, how errors name their source, and that configuration is read from the user's own checkout and home, never from a run.

### Modified Capabilities
- `prompt-layering`: the user and project override locations move to the new directories.
- `approval-policy`: a project configuration that loosens the user's policy, risk settings or budgets is shown at the plan gate and recorded in the trace.

## Impact

- Code: configuration loading and the CLI's config and prompt-directory resolution, the schema defaults for the prompt directory and sensitive paths, `init`, the plan gate's displayed flags and the trace record, plus the tests and end-to-end support that write `.factory/...`.
- Docs: `docs/configuration.md` (locations, layering, the loosening warning), README.
- No new dependencies. The agent environment allow-list is unchanged: agents do not receive `SOFTWARE_FACTORY_HOME`.
- Users of the unpublished prototype move their `.factory/` folder to `.software-factory/` once.
