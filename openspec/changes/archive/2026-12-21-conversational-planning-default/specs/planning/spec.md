## ADDED Requirements

### Requirement: Conversational planning by default
The `run` command SHALL plan conversationally by default when a terminal is attached, SHALL plan headlessly when `--headless` is given or the configuration sets `planning.mode` to `"headless"`, SHALL let a command-line flag override the configuration, and SHALL reject `--interactive` combined with `--headless` as a usage error.

#### Scenario: Default with a terminal
- **WHEN** `run "<request>"` is invoked with a terminal attached, no mode flag and no `planning.mode` setting
- **THEN** the planner runs as an interactive session and the run records the planning mode `interactive`

#### Scenario: Headless flag
- **WHEN** `run "<request>" --headless` is invoked with a terminal attached
- **THEN** the planner runs headlessly and the run records the planning mode `headless`

#### Scenario: Headless by configuration
- **WHEN** the configuration sets `planning.mode` to `"headless"` and `run` is invoked with a terminal attached and no mode flag
- **THEN** the planner runs headlessly

#### Scenario: Flag overrides configuration
- **WHEN** the configuration sets `planning.mode` to `"headless"` and `run "<request>" --interactive` is invoked with a terminal attached
- **THEN** the planner runs as an interactive session

#### Scenario: Conflicting flags
- **WHEN** `run "<request>" --interactive --headless` is invoked
- **THEN** the command exits with a usage error and no run is created

#### Scenario: Invalid configured mode
- **WHEN** the configuration sets `planning.mode` to a value other than `"interactive"` or `"headless"`
- **THEN** configuration validation fails and names `planning.mode`

### Requirement: Headless fallback without a terminal
When no terminal is attached and conversational planning was not forced with `--interactive`, the factory SHALL plan headlessly instead of failing, SHALL print a notice saying planning is headless because no terminal is attached, and SHALL record the requested mode, the mode used and the reason in the run trace as metadata; `--interactive` without a terminal SHALL be a usage error that names `--headless`.

#### Scenario: No terminal, default mode
- **WHEN** `run "<request>"` is invoked without a terminal, with no mode flag and no `planning.mode` setting
- **THEN** the planner runs headlessly, a notice about the missing terminal is printed, the run records the planning mode `headless`, and the trace holds an event naming the requested mode `interactive`, the used mode `headless` and the reason `no-terminal`

#### Scenario: No terminal, interactive forced
- **WHEN** `run "<request>" --interactive` is invoked without a terminal
- **THEN** the command exits with a usage error that mentions `--headless` and no run is created

#### Scenario: Re-planning without a terminal
- **WHEN** a run whose planning mode is `interactive` must re-plan after a rejection and is continued without a terminal
- **THEN** the re-plan runs headlessly and the notice and trace event are emitted as for a new run

### Requirement: Requirements discovery before writing the plan
In conversational planning the planner's fixed core instructions SHALL require it to classify the request as a feature, an improvement or a bug fix, converse with the user until their expectations are clear, present a written requirements brief, and wait for the user's explicit confirmation of that brief before writing anything under the plan directory.

#### Scenario: Core rules in the interactive prompt
- **WHEN** the prompt for either planner is assembled in interactive mode
- **THEN** its core layer requires classifying the request as feature, improvement or bug fix, presenting a requirements brief, and writing nothing under `openspec/` until the user explicitly confirms the brief

#### Scenario: Core rules survive role overrides
- **WHEN** a project prompt file appends to or, with replacement allowed, replaces the planner role layer
- **THEN** the assembled interactive prompt still contains the confirm-before-writing rule in its core layer

#### Scenario: Headless prompt does not converse
- **WHEN** the prompt for either planner is assembled in headless mode
- **THEN** it forbids asking questions, requires classifying the request, and requires a requirements brief marked as assumed

### Requirement: Elicitation guidance for the planner
The built-in planner role prompts SHALL give type-specific questions for feature, improvement and bug-fix requests and the general techniques of playing back understanding, offering concrete options with a recommended default, raising edge cases and failure modes, asking about the problem behind a proposed solution, and offering suggestions the user may accept or decline.

#### Scenario: Elicitation guidance in the role prompts
- **WHEN** the built-in prompt for either planner is assembled
- **THEN** the role layer names the bug-fix questions (reproduction, expected versus actual behaviour, regression scope), the feature questions (who it is for, the outcome, non-goals), the improvement questions (the current pain, how improvement is measured), and the suggestion technique

### Requirement: Requirements brief in the plan
A plan SHALL accept an optional `## Requirements Brief` section in `proposal.md`, SHALL carry its text when present, SHALL remain valid when it is absent, and the plan gate SHALL show the brief before the requirements when the plan carries one.

#### Scenario: Plan with a brief
- **WHEN** a plan's `proposal.md` contains a `## Requirements Brief` section
- **THEN** the loaded plan carries the brief text and the plan gate summary shows it

#### Scenario: Plan without a brief
- **WHEN** a plan's `proposal.md` has no `## Requirements Brief` section
- **THEN** the plan still validates and the plan gate summary shows no brief heading
