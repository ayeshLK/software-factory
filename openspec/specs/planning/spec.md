# planning Specification

## Purpose

Defines the Plan contract the factory consumes and the planners that produce it, so the factory works with or without the OpenSpec CLI and on any stack.

## Requirements

### Requirement: Plan contract
A plan SHALL contain requirements each with one or more scenarios and stable identifiers, ordered tasks with dependencies, a declared risk level, proposed verification commands and recorded assumptions, and SHALL carry an approved marker with a content hash once approved.

#### Scenario: Complete plan accepted
- **WHEN** a plan contains all required parts
- **THEN** it passes plan validation

#### Scenario: Requirement without scenario
- **WHEN** a plan contains a requirement with no scenario
- **THEN** validation fails and names the requirement

#### Scenario: Missing risk or verification commands
- **WHEN** a plan has no declared risk or no proposed verification commands
- **THEN** validation fails and names the missing part

### Requirement: Planner selection
The factory SHALL use the OpenSpec planner when the OpenSpec CLI is available and the project uses OpenSpec, SHALL otherwise use the built-in planner, and SHALL allow the user to override the choice by flag or configuration.

#### Scenario: OpenSpec present
- **WHEN** the OpenSpec CLI is installed and the project has an OpenSpec directory
- **THEN** the OpenSpec planner is selected

#### Scenario: OpenSpec absent
- **WHEN** the OpenSpec CLI is not installed
- **THEN** the built-in planner is selected without error

#### Scenario: Explicit override
- **WHEN** the user selects the built-in planner on a machine with OpenSpec
- **THEN** the built-in planner is used

### Requirement: Built-in interactive planning
The built-in planner SHALL run an interactive harness session in which the agent asks the user clarifying questions and explores the repository, and SHALL produce a plan in an OpenSpec-compatible on-disk layout without requiring the OpenSpec CLI.

#### Scenario: Clarifying questions
- **WHEN** a request leaves scope or behavior ambiguous
- **THEN** the planner asks the user questions before writing the plan

#### Scenario: OpenSpec-compatible output
- **WHEN** the built-in planner finishes
- **THEN** the plan files use the proposal, specs, design and tasks layout and requirement and scenario syntax that OpenSpec reads

### Requirement: Headless planning
The factory SHALL support planning without a live conversation, in which the planner proceeds on recorded assumptions.

#### Scenario: Unattended planning
- **WHEN** planning runs in headless mode
- **THEN** the planner records its assumptions in the plan and does not wait for input

### Requirement: Planner gates
After every planner step the factory SHALL verify that only the plan directory changed, that the plan validates, and that each new requirement set has a purpose statement, and SHALL give failures back to the planner for at most the configured number of retries.

#### Scenario: Plan fails validation
- **WHEN** the planner produces an invalid plan
- **THEN** the validation output is returned to the planner for a retry

#### Scenario: Planner exhausts retries
- **WHEN** the plan is still invalid after the retry limit
- **THEN** the run moves to awaiting human with the validation output

### Requirement: Task progress owned by the factory
Only the factory SHALL mark a task done, and only after that task's gates pass.

#### Scenario: Agent marks its own task
- **WHEN** an agent step changes a task's completion marker
- **THEN** the factory treats it as a plan modification and rejects the step

### Requirement: Planner conformance
Both planners SHALL produce plans that the same downstream checks accept, verified by a shared conformance suite of fixture plans.

#### Scenario: Fixture plans from both planners
- **WHEN** the conformance suite runs fixture plans from the OpenSpec and built-in planners
- **THEN** each passes the same plan-contract checks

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

### Requirement: Planning chat inside the factory CLI
When interactive planning uses the chat UI, the factory SHALL hold the conversation in its own terminal session and SHALL NOT hand the terminal to the harness's interactive program. Each non-empty user line SHALL be sent as one non-interactive harness turn that continues the same harness session. The agent's reply text SHALL be written to the factory's output as it arrives, except for the text that must be held to wrap or style it, and a working indicator SHALL be shown while a turn runs.

#### Scenario: First turn starts the conversation
- **WHEN** a run plans interactively with the chat UI on the Claude Code harness
- **THEN** the harness is invoked non-interactively with the planner prompt and streamed output, the harness's interactive program is never launched, and the agent's reply text appears in the factory's output

#### Scenario: Later turns resume the same session
- **WHEN** the user types a reply after the first turn
- **THEN** the harness is invoked non-interactively, resuming the session id from the first turn, with the user's reply as the prompt

#### Scenario: Codex conversation
- **WHEN** a run plans interactively with the chat UI on the Codex harness and the user replies after the first turn
- **THEN** the reply is sent as a non-interactive resume of the thread id the first turn reported

#### Scenario: Reply streamed as it arrives
- **WHEN** the harness emits a reply in several streamed parts
- **THEN** each part is written to the factory's output before the turn finishes, except for a partial word, an unfinished Markdown element or escape sequence, and line breaks at the end, which are held until later text or the end of the message settles them

#### Scenario: Empty line ignored
- **WHEN** the user submits an empty or whitespace-only line
- **THEN** no harness turn is started and the prompt is shown again

### Requirement: Planning chat shows messages and turn metadata only
The planning chat SHALL show the agent's message text and SHALL NOT show tool calls or tool output. After each reply it SHALL print one separate metadata line with the turn's input and output tokens and its cost, leaving out any value the harness did not report.

#### Scenario: Tool activity hidden
- **WHEN** a turn's stream contains tool calls and tool results as well as message text
- **THEN** only the message text is written to the conversation output

#### Scenario: Metadata line with cost
- **WHEN** a Claude Code turn finishes and reports tokens and cost
- **THEN** one line after the reply shows the input tokens, output tokens and cost

#### Scenario: Metadata line without cost
- **WHEN** a Codex turn finishes and reports tokens but no cost
- **THEN** the metadata line shows the tokens and does not mention cost

### Requirement: Ending the planning chat
The user SHALL end the planning chat by typing `/done` or by closing input (Ctrl-D). The factory SHALL then run the planner gates. When a gate fails and retries remain, the factory SHALL send the gate problems to the planner as the next turn of the same session and continue the chat. When the gates pass, the run SHALL continue to plan approval.

#### Scenario: Done with a valid plan
- **WHEN** the planner has written a valid plan and the user types `/done`
- **THEN** the planner gates pass and the run moves to awaiting plan approval

#### Scenario: End of input treated as done
- **WHEN** the user closes input with Ctrl-D after the planner has written a valid plan
- **THEN** the run behaves as if `/done` had been typed

#### Scenario: Gate failure continues the conversation
- **WHEN** the user types `/done` and the plan fails validation with retries remaining
- **THEN** the validation problems are sent to the planner as a turn in the same session, the reply is shown, and the user is prompted again

#### Scenario: Retries exhausted
- **WHEN** the user types `/done` and the plan still fails validation after the retry limit
- **THEN** the run moves to awaiting human with the validation problems, as with other planning failures

### Requirement: Planning chat failures and interruption
A failed or timed-out chat turn SHALL show its error and fail the planning step without retrying the turn. An interrupt (Ctrl-C) during a turn SHALL stop the harness process and fail the planning step. In both cases the run SHALL stop in the same state that a failed interactive planning session produces today, so it can be resumed or rejected.

#### Scenario: Harness turn fails
- **WHEN** a chat turn exits with a non-zero status
- **THEN** the error is shown, no further turn is started, and the run moves to awaiting human with a planning step failure

#### Scenario: Interrupt during a turn
- **WHEN** the user presses Ctrl-C while a chat turn is running
- **THEN** the harness process is stopped and the run moves to awaiting human with a planning step failure

### Requirement: Planning UI selection
Interactive planning SHALL use the chat UI by default. The setting `planning.ui` SHALL accept `"chat"` or `"native"`, and the `run` flag `--planning-ui chat|native` SHALL override it. `native` SHALL hand the terminal to the harness's interactive program as before this change. The planning UI SHALL NOT affect headless planning or the choice between interactive and headless planning.

#### Scenario: Default UI
- **WHEN** `run "<request>"` plans interactively with no `planning.ui` setting and no `--planning-ui` flag
- **THEN** planning uses the chat UI

#### Scenario: Native by configuration
- **WHEN** the configuration sets `planning.ui` to `"native"` and `run` plans interactively
- **THEN** the harness's interactive program is launched attached to the terminal

#### Scenario: Flag overrides configuration
- **WHEN** the configuration sets `planning.ui` to `"native"` and `run "<request>" --planning-ui chat` plans interactively
- **THEN** planning uses the chat UI

#### Scenario: Invalid flag value
- **WHEN** `run "<request>" --planning-ui fancy` is invoked
- **THEN** the command exits with a usage error naming `--planning-ui` and no run is created

#### Scenario: Invalid configured value
- **WHEN** the configuration sets `planning.ui` to a value other than `"chat"` or `"native"`
- **THEN** configuration validation fails and names `planning.ui`

#### Scenario: Headless unaffected
- **WHEN** `run "<request>" --headless --planning-ui chat` is invoked with a terminal attached
- **THEN** planning runs headlessly without a chat

### Requirement: Planner prompt for the chat UI
In the chat UI, the core interactive planner rules SHALL tell the planner that the conversation is text only, that it asks its questions in plain text, and that when the plan files are ready it tells the user to type `/done`. In the native UI, the rules SHALL keep telling the planner that the user can exit the session.

#### Scenario: Chat prompt
- **WHEN** the interactive planner prompt is assembled for the chat UI
- **THEN** the core layer mentions `/done` and plain-text questions and does not tell the user to exit the session

#### Scenario: Native prompt
- **WHEN** the interactive planner prompt is assembled for the native UI
- **THEN** the core layer tells the planner the user can exit the session when the plan files are ready

### Requirement: Verification-only tasks
A task line in the plan MAY end with the marker `(verify-only)` to declare that the task changes nothing and only needs the pinned verification commands to pass. Planners SHALL be told not to add tasks whose only work is to run the project's checks, because the factory runs the pinned commands before shipping, and to use the marker only for a task that truly changes nothing.

#### Scenario: Marked task parsed
- **WHEN** a task line ends with `(verify-only)`, with or without a `(depends: ...)` marker
- **THEN** the plan records the task as verification-only and its description excludes the markers

#### Scenario: Unmarked task
- **WHEN** a task line has no `(verify-only)` marker
- **THEN** the plan records it as an ordinary task that ships its own tests

#### Scenario: Planner guidance
- **WHEN** the core prompt layer for the planner is assembled
- **THEN** it tells the planner not to add a task that only runs the project's checks, and describes the marker

### Requirement: Verification-only tasks are visible at the plan gate
The plan gate SHALL mark each verification-only task in the summary a person approves.

#### Scenario: Plan with a verification-only task
- **WHEN** a plan with a verification-only task reaches the plan gate
- **THEN** the summary lists that task with a verify-only mark

### Requirement: Removed requirements are part of the plan
The plan SHALL record each requirement its change removes, with the name and the stated reason, and SHALL show them to the roles that write tests and code so they can tell which existing behavior no longer holds.

#### Scenario: Plan removes a requirement
- **WHEN** a plan's spec delta lists a requirement under its removed requirements
- **THEN** the plan records the requirement's name and reason

#### Scenario: Plan removes nothing
- **WHEN** a plan has no removed requirements
- **THEN** the plan records none and the role input has no removed-requirements section

#### Scenario: Roles see what is removed
- **WHEN** the input for a tester, reviewer or coder step is built for a plan that removes a requirement
- **THEN** it lists the removed requirement and its reason next to the requirements and scenarios

### Requirement: Tasks declare the scenarios they cover
A task line in the plan MAY end with the marker `(covers: <id>, ...)`, in any order with the other task markers. Each id SHALL be a scenario id or a requirement id, and a requirement id SHALL stand for all scenarios of that requirement. The plan SHALL record the scenarios each task covers.

#### Scenario: Scenario ids in the marker
- **WHEN** a task line ends with a `covers` marker listing two scenario ids, before or after a `(depends: ...)` marker
- **THEN** the plan records those two scenarios for the task, keeps its dependencies, and its description excludes the markers

#### Scenario: Requirement id in the marker
- **WHEN** a task's `covers` marker lists a requirement id
- **THEN** the plan records every scenario of that requirement for the task, each once

#### Scenario: Task without the marker
- **WHEN** a task line has no `covers` marker
- **THEN** the plan still loads and records no covered scenarios for the task

### Requirement: Every scenario has an owner
Planner validation SHALL reject a plan in which a scenario is covered by no task, a `covers` id is neither a scenario nor a requirement of the plan, or a verification-only task has a `covers` marker. Each problem SHALL name the ids or the task to fix. Several tasks MAY cover the same scenario.

#### Scenario: Scenario without an owner
- **WHEN** a planner produces a plan in which no task covers one of the scenarios
- **THEN** validation fails, and the problem returned to the planner names that scenario's id

#### Scenario: Unknown id in the marker
- **WHEN** a task's `covers` marker lists an id that is not in the plan
- **THEN** validation fails and names the task and the id

#### Scenario: Verification-only task with the marker
- **WHEN** a verification-only task has a `covers` marker
- **THEN** validation fails and names the task

#### Scenario: Fully covered plan
- **WHEN** every scenario is covered by at least one ordinary task, one scenario is covered by two tasks, and another task has no marker
- **THEN** validation reports no coverage problem

### Requirement: Approved plans are not re-judged for coverage
Loading a plan that a person has already approved SHALL NOT apply the coverage rules, so a run approved before these rules existed continues as before.

#### Scenario: Run approved before the marker existed
- **WHEN** a building run's approved plan has no `covers` markers and the run is continued
- **THEN** the plan loads and the next task runs

### Requirement: Planners are told to cover every scenario
The planner's core prompt layer SHALL describe the `covers` marker and how ids are formed, and SHALL require every scenario to be covered by the task that completes its behavior, including scenarios restated from an existing requirement.

#### Scenario: Coverage guidance in the core layer
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer describes the marker and says that a plan with an uncovered scenario is rejected

### Requirement: Tasks can declare an interface
A task line in the plan MAY carry the marker `(interface: <path> exports <name>, ...; <path> exports <name>, ...)`, in any order with the other task markers. Each entry SHALL name a file path that the task creates or changes and the names that file exports for other code or tests to use. The plan SHALL record the entries per task, and a task with no marker SHALL record none. A marker SHALL NOT contain parentheses, so a signature is written as a name only.

#### Scenario: Interface marker
- **WHEN** a task line ends with `(interface: src/slug.ts exports slugify, truncate)`
- **THEN** the plan records one entry for that task naming the path `src/slug.ts` and the exports `slugify` and `truncate`

#### Scenario: Two files
- **WHEN** a task's marker names two paths separated by a semicolon
- **THEN** the plan records both entries in order

#### Scenario: Marker with other markers
- **WHEN** a task line has a `depends`, a `covers` and an `interface` marker in any order
- **THEN** all three are recorded

#### Scenario: No marker
- **WHEN** a task line has no `interface` marker
- **THEN** the plan records no interface for it

#### Scenario: Person removes a marker at the plan gate
- **WHEN** a person edits the proposed plan to delete a task's `interface` marker before approving it
- **THEN** the approved plan records no interface for that task and the task is built in sequence

#### Scenario: Malformed marker
- **WHEN** an `interface` marker has an entry without a path, without any export, or on a verification-only task
- **THEN** planner validation rejects the plan and names the task

### Requirement: Planners are told when to declare an interface
The core planner prompt SHALL tell the planner to declare an interface for every task that adds or changes a module, function or file that other code or tests import, and to leave it out for tasks that only run commands or edit documents. The text SHALL be in the core layer so that no prompt file can remove it.

#### Scenario: Interface guidance in the core layer
- **WHEN** the planner's system prompt is built
- **THEN** it contains the interface guidance and a prompt file cannot remove it

### Requirement: A plan can declare a setup command
A plan MAY declare one setup command in a `## Setup` section of `design.md`, written as `- name: \`command\``. The plan gate SHALL show it apart from the verification commands, and the person MAY edit it there. It SHALL be pinned in the run when the plan is approved and SHALL NOT be run as a verification command.

#### Scenario: Setup declared
- **WHEN** the plan's `design.md` has a `## Setup` section with one command
- **THEN** the plan gate shows the command as the setup the factory will run before the first task, and approval pins it in the run

#### Scenario: No setup declared
- **WHEN** the plan has no `## Setup` section
- **THEN** the plan is valid and the run has no setup command

#### Scenario: More than one setup command
- **WHEN** the `## Setup` section has more than one command
- **THEN** the plan is not valid and the problem names the section

#### Scenario: Edited at the gate
- **WHEN** the person edits the setup command at the plan gate
- **THEN** the edited command is the one pinned, as with the verification commands

#### Scenario: Not a verification command
- **WHEN** a plan declares a setup command
- **THEN** the pinned verification commands, the red check and the final checks do not include it

### Requirement: Planners are told when to declare a setup command
The planner's core instructions SHALL tell it to declare a setup command when the repository needs one before its verification commands can run, to prefer the lockfile-exact form, and to leave the section out when nothing needs installing. Prompt files SHALL NOT be able to change this.

#### Scenario: Repository needs an install
- **WHEN** a planner is assembled for a repository
- **THEN** its prompt describes the `## Setup` section and when to write it

#### Scenario: Prompt file tries to remove it
- **WHEN** a prompt file tries to override the core layer's setup instructions
- **THEN** the core layer's text is kept

### Requirement: Planners are told to state what a task does not do
The core planner prompt SHALL tell the planner to end a task's description with a sentence beginning "Not in this task:" that names what the task leaves out, whenever the requirements or design invite over-building, and to omit the sentence otherwise. The text SHALL be in the core layer so that no prompt file can remove it.

#### Scenario: Exclusion guidance in the core layer
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer contains the guidance and a prompt file cannot remove it

### Requirement: Planning chat layout
The planning chat SHALL lay out each turn in this order: the dim working indicator, a `Planner` label on its own line, the reply indented by two spaces, one blank line, the dim metadata line indented by two spaces, one blank line, and the `You> ` prompt. One line break SHALL be written after each non-empty line the user submits, which leaves one blank line after it on a terminal. The layout SHALL be the same with and without colour.

#### Scenario: Order of a turn
- **WHEN** a turn replies with text and reports tokens, and output is not a terminal
- **THEN** the output is the working indicator line, `Planner`, the reply indented by two spaces, a blank line, the metadata line indented by two spaces and a blank line, and then the next line is read

#### Scenario: Indicator erased on a terminal
- **WHEN** output is a terminal and the first reply text arrives, with or without colour
- **THEN** the working indicator is erased with a cursor code before `Planner` is written

#### Scenario: Blank lines around a reply
- **WHEN** a reply starts with blank lines and ends with several line breaks
- **THEN** no blank line is shown between `Planner` and the reply, and exactly one follows the reply

#### Scenario: Nothing to show
- **WHEN** a turn succeeds without any text, or without tokens and cost
- **THEN** the `Planner` label or the metadata line is left out together with its blank line

#### Scenario: Break after the user's line
- **WHEN** the user submits a whitespace-only line and then a reply
- **THEN** one line break is written after the reply, before the next working indicator, and none after the whitespace-only line

#### Scenario: Resize between messages
- **WHEN** the terminal's column count changes between two messages
- **THEN** the second message wraps at the new column count

### Requirement: Planning chat colours
On a terminal without `NO_COLOR`, the planning chat SHALL show the prompt and the typed text in the user colour, the `Planner` label in the planner colour, the working indicator and metadata dim, and errors in the failure colour. With `NO_COLOR` or without a terminal it SHALL write no colour codes. `NO_COLOR` SHALL be read from the environment given to the CLI.

#### Scenario: Colours on a terminal
- **WHEN** a chat turn runs with colour enabled
- **THEN** the `Planner` label uses colour 35, and the working indicator and the metadata line are dim

#### Scenario: NO_COLOR on a terminal
- **WHEN** the CLI plans with the chat, its output is a terminal and `NO_COLOR` is `1` in the environment given to the CLI
- **THEN** no colour, bold, italic or dim code is written, and the working indicator is still erased

#### Scenario: Typed text
- **WHEN** the prompt is shown with colour and the user types a line and presses Enter
- **THEN** colour 36 is opened with the prompt and not reset before the typed text is echoed, it is reset once the line is read, and the returned line contains no escape character

#### Scenario: Colour reset when input ends
- **WHEN** the prompt is shown with colour and the user presses Ctrl-D or Ctrl-C, or the chat is closed
- **THEN** the user colour is reset

#### Scenario: Error text
- **WHEN** a turn fails with an error that contains escape sequences
- **THEN** the error is shown without them, in the failure colour when colour is enabled, and starts on its own line after any partial reply

### Requirement: Message boundaries in the planning chat
A harness adapter's chat turn SHALL accept an optional callback and call it when an assistant text message starts, before that message's text. The planning chat SHALL separate two messages of one turn with exactly one blank line. An adapter that never calls it SHALL behave as if the turn had one message.

#### Scenario: Claude Code messages
- **WHEN** a Claude Code turn streams a text block, a tool call and a second text block
- **THEN** the callback is called twice, each time before the text of its block, and not for the tool call

#### Scenario: Codex messages
- **WHEN** a Codex turn completes two agent messages with a command between them
- **THEN** the callback is called twice, each time before the text of its message

#### Scenario: Callback omitted
- **WHEN** a chat turn runs on either adapter without the callback
- **THEN** the text is streamed and the turn's result is returned as before

#### Scenario: Two messages in one turn
- **WHEN** an adapter reports two messages with text in one turn
- **THEN** one `Planner` label is shown and exactly one blank line separates the messages, even when the first ends with line breaks or an unclosed Markdown element

#### Scenario: Message without text
- **WHEN** an adapter reports a message start and no text follows it
- **THEN** no extra blank line is written for it

#### Scenario: Adapter without boundaries
- **WHEN** an adapter streams several parts and never calls the callback
- **THEN** the parts are shown as one message with no blank line added between them

### Requirement: Tasks can carry directions for one role
A task in the plan MAY carry directions for one role on indented lines under its task line, each written `- [coder] <text>` or `- [tester] <text>`, one direction per line. The plan SHALL record them per task and role. A task with no such line SHALL record none.

#### Scenario: Directions recorded by role
- **WHEN** a task line is followed by an indented `[coder]` line and an indented `[tester]` line
- **THEN** the plan records each direction under its role and leaves the task's own description unchanged

#### Scenario: Unknown tag
- **WHEN** a line under a task is tagged with a word other than `coder` or `tester`
- **THEN** the plan is rejected with a problem that names the task and the line

#### Scenario: Direction that would be lost
- **WHEN** a tagged line is not indented, or is followed by an indented line that continues its text
- **THEN** the plan is rejected rather than dropping the text

#### Scenario: Ordinary sub-items
- **WHEN** a task has indented lines that carry no tag, such as a checkbox or a link, including a reference link whose definition is in the file
- **THEN** the plan is read as before

#### Scenario: Verification-only task
- **WHEN** a verification-only task has a tagged line
- **THEN** the plan is rejected, as no agent works on the task

### Requirement: Role directions are visible at the plan gate
The plan gate SHALL show each task's directions under the task, labelled with their role, before a person approves the plan.

#### Scenario: Shown for approval
- **WHEN** a plan with `[coder]` and `[tester]` lines is presented
- **THEN** each line appears under its task with its role

### Requirement: Planners are told how to direct each role
The core planner prompt SHALL tell the planner to put directions meant for one role on that role's tagged lines, to keep required behavior in scenarios or the task's shared text, to write a scenario for every visible behavior the design decides, and to write each design decision with its reason on one line. The text SHALL be in the core layer.

#### Scenario: Guidance in the core layer
- **WHEN** the planner's system prompt is built
- **THEN** it contains the guidance on role lines and on scenarios for design decisions

### Requirement: A plan can carry a title
A plan MAY carry a title in a `## Title` section of `proposal.md`. The factory SHALL remove terminal control characters and surrounding whitespace from it, and SHALL use it when the result is one line of 1 to 100 characters.

#### Scenario: Usable title
- **WHEN** the section holds `Remove temporary folders left by tests`, with blank lines around it
- **THEN** the plan carries exactly that title

#### Scenario: Title at the limit
- **WHEN** the section holds one line of exactly 100 characters, one of them an emoji
- **THEN** the plan carries the whole title

#### Scenario: Control characters in the title
- **WHEN** the title contains a terminal colour sequence
- **THEN** the plan carries the title's text without the sequence

#### Scenario: Style rules are not checked
- **WHEN** the title is `Fix CI.`, which has two words and a full stop
- **THEN** the plan carries it as written

### Requirement: An unusable title does not fail the plan
A plan whose title is missing, empty, longer than 100 characters or more than one line SHALL pass validation with no problem reported to the planner, and SHALL carry no title. The factory SHALL NOT shorten a title to make it fit.

#### Scenario: No title
- **WHEN** an otherwise valid plan has no `## Title` section, or an empty one
- **THEN** it validates without problems and carries no title

#### Scenario: Title too long
- **WHEN** an otherwise valid plan has a title of 101 characters
- **THEN** it validates without problems and carries no title

#### Scenario: Title of two lines
- **WHEN** an otherwise valid plan has two lines of text in its `## Title` section
- **THEN** it validates without problems and carries no title

### Requirement: The title is visible at the plan gate
The first line of the summary at the plan gate SHALL show the plan's title or, when there is none that can be used, say why.

#### Scenario: Title shown
- **WHEN** a plan titled `Add a slugify helper` reaches the plan gate
- **THEN** the first line of the summary is `Title: Add a slugify helper`

#### Scenario: Missing title explained
- **WHEN** a plan without a title reaches the plan gate
- **THEN** the first line of the summary is `Title: none (the plan has no title)`

#### Scenario: Long title explained
- **WHEN** a plan with a title of 101 characters reaches the plan gate
- **THEN** the first line of the summary is `Title: none (the title has 101 characters; the limit is 100)`

#### Scenario: Two lines explained
- **WHEN** a plan with a title of two lines reaches the plan gate
- **THEN** the first line of the summary is `Title: none (the title has more than one line)`

### Requirement: Planners are told to write a title
The core planner prompt SHALL tell the planner to write a `## Title` section that names the outcome, starts with a verb and says what it acts on, in 4 to 8 words and at most 60 characters, in sentence case, with no full stop, file paths or run ids. The text SHALL be in the core layer so that no prompt file can remove it.

#### Scenario: Title guidance in the core layer
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer describes the `## Title` section with the 4 to 8 words and the 60 characters, and a prompt file cannot remove it

### Requirement: A task ID holds no path separator
A plan SHALL be rejected when a task ID contains `/` or `\`, with a problem that names the task, as the ID is used in file names. Requirement and scenario IDs are not affected.

#### Scenario: Slash
- **WHEN** a task line's ID is `api/1`
- **THEN** the plan is rejected with a problem that names `api/1`

#### Scenario: Backslash
- **WHEN** a task line's ID is `api\1`
- **THEN** the plan is rejected with a problem that names the task

#### Scenario: Scenario IDs
- **WHEN** a task whose ID is `1.1` covers a scenario ID that contains `/`
- **THEN** the plan is accepted

### Requirement: A plan can declare a red check command
A plan MAY declare one red check command in a `## Red check` section of `design.md`, written as `- name: \`command\``. The command SHALL contain the placeholder `{testFiles}`. The plan gate SHALL show it apart from the verification commands, and the person MAY edit it there. It SHALL be pinned in the run when the plan is approved and SHALL NOT be run as a verification command.

#### Scenario: Declared
- **WHEN** the plan's `design.md` has a `## Red check` section with one command containing `{testFiles}`
- **THEN** the plan gate shows it as the command the red check will run, and approval pins it in the run

#### Scenario: Not declared
- **WHEN** the plan has no `## Red check` section
- **THEN** the plan is valid and the run has no red check command

#### Scenario: Placeholder missing
- **WHEN** the section's command does not contain `{testFiles}`
- **THEN** the plan is not valid and the problem names the section and the placeholder

#### Scenario: More than one command
- **WHEN** the `## Red check` section has more than one command
- **THEN** the plan is not valid and the problem names the section

#### Scenario: Not a verification command
- **WHEN** a plan declares a red check command
- **THEN** verification and the final checks do not include it

### Requirement: Planners are told when to declare a red check command
The planner SHALL be told to declare a red check command when the project documents how to run chosen test files, to include any build step those tests need, and to leave the section out otherwise.

#### Scenario: Planner instructions
- **WHEN** a plan is asked for
- **THEN** the planner's instructions describe the `## Red check` section and the `{testFiles}` placeholder

### Requirement: Planners are told to settle what a destructive change may remove
The core planner prompt SHALL tell the planner what a plan must settle when the change deletes or overwrites anything that may hold someone's work or data, such as files, folders, branches, worktrees or stored records. The text SHALL be in the core layer so that no prompt file can remove it.

#### Scenario: Identified by location and owner
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer says that such a plan states exactly what may be removed or replaced, and identifies it by its location and who or what owns it, never by its name alone

#### Scenario: What must be left alone
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer says that such a plan has a scenario for what must be left alone

#### Scenario: Uncertain identification is refused
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer says that such a plan has a scenario in which identification is uncertain, the action is refused and nothing changes

#### Scenario: Recovery
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer says that such a plan states how a person can recover what was removed or replaced, or says plainly that they cannot

#### Scenario: Replacing prompt file
- **WHEN** a project or user prompt file replaces or adds to the role layer of either planner, in interactive or headless mode
- **THEN** the core layer still contains the whole rule, unchanged

### Requirement: The rule for destructive changes is limited to them
The core planner prompt SHALL limit the rule for destructive changes to what the delivered software, a script or a migration removes or replaces when it runs.

#### Scenario: Nothing deleted or overwritten
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer says to add none of these items, and not to mention them, when the change deletes and overwrites nothing of this kind

#### Scenario: The project's own source
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer says that the rule does not cover edits to the project's own tracked source

#### Scenario: Other roles
- **WHEN** the prompt for a coder, tester, reviewer or publisher is assembled
- **THEN** its core layer does not contain the rule

### Requirement: Planners are told what to do when a removal cannot be settled
The core planner prompt SHALL say what the planner does when it cannot tell what may be removed or replaced, or who or what owns it: ask the user in interactive mode, and choose the narrowest certain set in headless mode.

#### Scenario: Interactive planning
- **WHEN** the prompt for either planner is assembled in interactive mode
- **THEN** its core layer tells the planner to ask the user before presenting the brief, and does not tell it to choose the narrowest set itself

#### Scenario: Headless planning
- **WHEN** the prompt for either planner is assembled in headless mode
- **THEN** its core layer tells the planner to choose the narrowest set it can identify with certainty, have everything else left alone and record that under `## Assumptions`, and does not tell it to ask the user
