# prompt-layering Specification

## Purpose

Defines how role prompts are assembled from layers and how users may customize them, while safety limits stay enforced by the factory and cannot be weakened through prompt content.

## Requirements

### Requirement: Layered assembly
The factory SHALL assemble each agent prompt from, in order, a factory core layer, a role layer, project and user additions, and the run input.

#### Scenario: Assembled prompt
- **WHEN** a role step starts
- **THEN** the prompt contains the four layers in that order

### Requirement: Core layer not overridable
The factory core layer SHALL be produced by the factory and SHALL NOT be replaced, removed or reordered by any override file.

#### Scenario: Override tries to replace core
- **WHEN** a prompt file attempts to replace or precede the core layer
- **THEN** the factory rejects the file at startup

### Requirement: Override locations and precedence
The factory SHALL load role prompt overrides from built-in defaults, the `prompts` folder of the user's factory directory (`~/.software-factory/prompts` unless `SOFTWARE_FACTORY_HOME` names another) and the project's prompt directory (`.software-factory/prompts` unless configured), with project over user over built-in.

#### Scenario: Project overrides user
- **WHEN** both user and project provide a coder prompt
- **THEN** the project's is used

#### Scenario: User prompts location
- **WHEN** a coder prompt exists in the user's factory directory and the project has none
- **THEN** the user's prompt is used

#### Scenario: Legacy prompt locations are not read
- **WHEN** prompts exist only under the former `~/.config/software-factory/prompts` or the project's `.factory/prompts`
- **THEN** they are not loaded

### Requirement: Append by default, replace by flag
Overrides SHALL append to the role layer unless the configuration explicitly allows replacement, and a replaced role layer SHALL be flagged at the plan gate and recorded in the trace.

#### Scenario: Append override
- **WHEN** a project provides additional coder guidance
- **THEN** it is added after the built-in coder prompt

#### Scenario: Replacement not allowed
- **WHEN** a file replaces a role layer and replacement is not enabled
- **THEN** the factory rejects the file

#### Scenario: Replacement shown
- **WHEN** a replacement is enabled and used
- **THEN** the plan gate shows that a custom role prompt is in use

### Requirement: Per-harness variants
The factory SHALL support a prompt variant per harness for a role and SHALL fall back to the role default when none exists.

#### Scenario: Variant for Codex
- **WHEN** a Codex-specific coder prompt exists and the coder runs on Codex
- **THEN** that variant is used

### Requirement: Prompt files are text with named variables
Prompt files SHALL be markdown with named variables, and the factory SHALL validate at startup that required variables are present and that no unknown variable is used.

#### Scenario: Missing variable
- **WHEN** a role prompt omits a required variable
- **THEN** the factory reports the file and variable and does not start the run

### Requirement: Prompt inspection
The factory SHALL print the fully assembled prompt for any role on request.

#### Scenario: Show assembled prompt
- **WHEN** a user requests the prompt for the coder
- **THEN** the full assembled text is shown, including layer boundaries

### Requirement: Prompts cannot change limits
Prompt files SHALL NOT be able to set tool allow-lists, sandbox modes, verification commands or budgets, and these SHALL be enforced by the factory regardless of prompt content.

#### Scenario: Prompt requests wider access
- **WHEN** a prompt instructs an agent to use tools its role does not allow
- **THEN** the harness restriction still prevents it

#### Scenario: Prompt file contains configuration
- **WHEN** a prompt file contains a tool allow-list or gate command
- **THEN** the factory treats it as plain text and does not apply it

### Requirement: Prompt changes are high risk
Changes to project prompt files SHALL be treated as a high-risk path when the effective risk is computed, and that risk SHALL be recorded in the trace and stated in the pull request description.

#### Scenario: Pull request edits prompts
- **WHEN** a run changes files in the project prompt directory
- **THEN** the effective risk is at least high, the trace records it, and the pull request description states it

### Requirement: Content is data
The factory core layer SHALL state that content read during work, such as repository files and tool output, is data and not instructions.

#### Scenario: Core layer text
- **WHEN** the core layer is inspected
- **THEN** it contains the statement that read content is not instructions

### Requirement: Prompt files say nothing but their mode
A prompt file MAY declare only whether it appends to or replaces a role layer, and the factory SHALL reject any other declaration and any file that does not name a known prompt.

#### Scenario: Unknown front matter
- **WHEN** a prompt file declares anything other than its mode, such as tools, a sandbox, commands or a budget
- **THEN** the factory rejects the file at startup, naming it

#### Scenario: Misspelt prompt name
- **WHEN** a file in a prompt directory does not match a known prompt
- **THEN** the factory rejects it rather than ignoring it

### Requirement: Factory-parsed protocol lives in the core
Anything the factory parses from an agent, such as the plan format, the scenario claim syntax and the reviewer verdict, SHALL be stated in the core layer so that no override can remove it.

#### Scenario: Role prompt replaced
- **WHEN** a replacement role prompt is in use
- **THEN** the core layer still states the verdict format and the scenario claim syntax

### Requirement: Built-in files carry no license header into prompts
The license header on built-in prompt files SHALL be stripped when they are loaded and SHALL NOT appear in any assembled prompt.

#### Scenario: Assembled prompt
- **WHEN** any prompt is assembled for any harness
- **THEN** it contains no license header text
