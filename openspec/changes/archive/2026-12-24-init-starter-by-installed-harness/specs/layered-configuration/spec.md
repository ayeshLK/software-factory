## MODIFIED Requirements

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

## ADDED Requirements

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
