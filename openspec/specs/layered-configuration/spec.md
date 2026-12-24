# layered-configuration Specification

## Purpose

Defines where the factory's configuration lives at user and project level, how the layers combine with the project last, how problems are traced to the file that caused them, and what keeps a run from changing the rules it runs under.

## Requirements

### Requirement: User and project configuration locations
The factory SHALL read configuration from a user file at `config.json` in the user's factory directory and a project file at `.software-factory/config.json` in the repository, and the user's factory directory SHALL be `~/.software-factory` unless the `SOFTWARE_FACTORY_HOME` environment variable names another.

#### Scenario: Default user directory
- **WHEN** `SOFTWARE_FACTORY_HOME` is not set
- **THEN** the user file is `~/.software-factory/config.json`

#### Scenario: Relocated user directory
- **WHEN** `SOFTWARE_FACTORY_HOME` names a directory
- **THEN** the user file and the user prompts are read from that directory

#### Scenario: Project file only
- **WHEN** only the project file exists
- **THEN** the factory behaves exactly as it does with that file as the whole configuration

### Requirement: Layered precedence with the project last
The factory SHALL build the effective configuration from built-in defaults, then the user file, then the project file, so that a setting made in the project file replaces the same setting from the user file.

#### Scenario: Project overrides user
- **WHEN** the user file and the project file both set the budgets
- **THEN** the project's values are used

#### Scenario: User supplies what the project omits
- **WHEN** the user file sets the role bindings and the project file sets only the risk settings
- **THEN** the effective configuration has the user's role bindings and the project's risk settings

### Requirement: Merge by section and by role
The factory SHALL merge layers per top-level section and SHALL merge the role bindings per role, so a layer can change one role without restating the others, and SHALL NOT merge the entries of a list: a list set in a later layer replaces the list from an earlier one.

#### Scenario: One role changed
- **WHEN** the user file binds all three roles and the project file binds only the reviewer
- **THEN** the planner and coder keep the user's bindings and the reviewer uses the project's

#### Scenario: List replaced
- **WHEN** both files set the sensitive paths
- **THEN** the effective list is the project's list

### Requirement: The merged result is validated and errors name their source
The factory SHALL validate the merged configuration against the configuration schema before any run starts, SHALL report each problem with the setting's path, and SHALL name the file a problem came from when it can be attributed to one.

#### Scenario: Required setting missing everywhere
- **WHEN** no layer sets the role bindings
- **THEN** the factory refuses to start, names the missing settings and says where configuration can be placed and that `init` writes a starter

#### Scenario: Invalid value in one file
- **WHEN** the project file sets a role binding to an unknown harness
- **THEN** the error names the project file and the setting

#### Scenario: Unreadable file
- **WHEN** a configuration file is not valid JSON
- **THEN** the error names that file

### Requirement: Explicit configuration file replaces the project file
The factory SHALL read the file named by `--config` in place of the project file and SHALL still apply the user file below it.

#### Scenario: Explicit file
- **WHEN** a command is run with `--config` naming a file
- **THEN** that file is the project layer and the repository's own project file is not read

### Requirement: One layer when the folders coincide
The factory SHALL read a configuration file once when the user's factory directory and the project's `.software-factory` directory resolve to the same folder.

#### Scenario: Home directory is a repository
- **WHEN** the repository root is the user's home directory
- **THEN** the file is read once and is not reported as a loosening or an override of itself

### Requirement: Configuration comes from the user's own checkout and home
The factory SHALL read the user and project configuration from the user's home and checkout, never from a run's branch or worktree, so a run cannot change the rules it runs under.

#### Scenario: Run edits its own configuration
- **WHEN** a run changes `.software-factory/config.json` on its branch
- **THEN** the running factory keeps using the configuration it started with, and the change is high risk when the pull request is reviewed

### Requirement: Configuration paths are sensitive by default
The factory's default sensitive paths SHALL include the project configuration files under `.software-factory`, and its default project prompt directory SHALL be `.software-factory/prompts`.

#### Scenario: Default sensitive path
- **WHEN** a change touches `.software-factory/config.json` and the sensitive paths are not configured
- **THEN** the computed risk is high

### Requirement: Legacy location is not read
The factory SHALL NOT read configuration or prompts from the former `.factory` project folder, and SHALL tell the user where they now belong when a legacy configuration file exists and no configuration was found.

#### Scenario: Legacy file only
- **WHEN** `.factory/config.json` exists and neither `.software-factory/config.json` nor a user file does
- **THEN** the factory does not use it and the error says the folder is now `.software-factory`

### Requirement: Starter files for both levels
The factory SHALL write a starter configuration for the project on `init` and for the user on `init --user`, SHALL NOT overwrite an existing file, and SHALL say which starter it wrote and what was and was not checked.

#### Scenario: User starter
- **WHEN** a user runs `init --user` and no user file exists
- **THEN** the starter is written to the user file

#### Scenario: Existing file
- **WHEN** the file already exists
- **THEN** it is left unchanged and the command says so

#### Scenario: Two inits at once
- **WHEN** two `init` commands for the same file run at the same moment
- **THEN** one writes the file, the other leaves it unchanged and says so, and neither overwrites the other

#### Scenario: Output names the starter
- **WHEN** `init` writes a starter
- **THEN** its output names the file, which starter it used, and whether the role bindings were checked

### Requirement: The removed policy setting is rejected
The factory SHALL refuse to load a configuration in which any layer sets `policy`, and the error SHALL name the file that sets it and say that the setting was removed and should be deleted.

#### Scenario: Project file still sets policy
- **WHEN** the project configuration file contains a `policy` section
- **THEN** the factory refuses to start and the error names the project file, the `policy` setting, and says to delete it

#### Scenario: User file still sets policy
- **WHEN** the user configuration file contains a `policy` section
- **THEN** the error names the user file

#### Scenario: Starter file
- **WHEN** `init` writes a starter configuration
- **THEN** the file has no `policy` section and loads without error

### Requirement: The starter fits the installed harnesses
The factory SHALL choose the starter's role bindings from the harness CLIs found on the machine, or from `--harness claude|codex|both`, which replaces detection. Both CLIs SHALL give a starter that spreads the roles across both providers, and one CLI a starter that uses only that provider. Every starter SHALL bind the tester role.

#### Scenario: Both installed
- **WHEN** both Claude Code and Codex are installed and `--harness` is not given
- **THEN** the planner, coder and tester are bound to Claude Code and the reviewer to Codex

#### Scenario: Claude Code only
- **WHEN** only Claude Code is installed
- **THEN** every role is bound to Claude Code, with the reviewer on a different model from the coder

#### Scenario: Codex only
- **WHEN** only Codex is installed
- **THEN** every role is bound to Codex, with the reviewer on a different model from the coder

#### Scenario: Single-provider note
- **WHEN** a starter that uses one provider is written
- **THEN** the output says that using both CLIs gives the reviewer a different provider from the coder

#### Scenario: Harness named
- **WHEN** `init --harness codex` runs on a machine where both are installed
- **THEN** the Codex-only starter is written and no detection result is used

### Requirement: No harness found
When neither harness CLI is found and `--harness` is not given, the factory SHALL warn and ask which harness the person uses, and SHALL stop without writing a file if it gets no answer.

#### Scenario: Neither installed, one chosen
- **WHEN** neither CLI is found and the person answers `claude`, `codex` or `both`
- **THEN** that starter is written and the output warns that the CLI was not found and points at `run --probe`

#### Scenario: Neither installed, no answer
- **WHEN** neither CLI is found and the person gives no answer
- **THEN** `init` exits with an error that names `--harness` and writes no file

#### Scenario: Neither installed, no terminal
- **WHEN** neither CLI is found and there is no terminal to ask on
- **THEN** `init` exits with an error that names `--harness` and writes no file

### Requirement: Starter bindings are checked before they are written
Before writing a starter that sets role bindings, the factory SHALL make one small read-only call for each distinct binding and SHALL report each role whose call fails with the reason. The check SHALL be skipped by `--no-probe`.

#### Scenario: Every binding works
- **WHEN** every call succeeds
- **THEN** the file is written and the output says the bindings were checked

#### Scenario: A binding fails with a terminal
- **WHEN** a call fails and a terminal is available
- **THEN** `init` lists the role, harness, model and reason, and asks whether to write the file anyway

#### Scenario: A binding fails without a terminal
- **WHEN** a call fails and there is no terminal
- **THEN** `init` exits with an error that lists each failure and writes no file

#### Scenario: Check skipped
- **WHEN** `init --no-probe` runs
- **THEN** no call is made, the file is written, and the output says the bindings were not checked

### Requirement: The project starter takes the user file into account
The project `init` SHALL write role bindings only for the required roles that no applicable user file binds, and SHALL say so when it writes bindings into a project file.

#### Scenario: User file binds every required role
- **WHEN** the user file binds the planner, coder and reviewer
- **THEN** the project file is written with no role bindings, and no harness question or detection is needed

#### Scenario: User file binds some roles
- **WHEN** the user file binds only the planner
- **THEN** the project file binds only the coder, the reviewer and the tester

#### Scenario: User file binds none
- **WHEN** no user file exists
- **THEN** the project file gets the starter bindings and the output says it now sets models for everyone who uses the repository

#### Scenario: Probe covers what will run
- **WHEN** the project file is written with no bindings because the user file binds every role
- **THEN** the check runs on the user file's bindings

### Requirement: The user starter needs no repository
`init --user` SHALL run outside a git repository.

#### Scenario: User starter outside a repository
- **WHEN** `init --user` runs in a directory that is not inside a git repository
- **THEN** the user file is written and no repository error is shown

#### Scenario: Project starter outside a repository
- **WHEN** `init` without `--user` runs in a directory that is not inside a git repository
- **THEN** it fails with the existing error that says the factory needs a repository
