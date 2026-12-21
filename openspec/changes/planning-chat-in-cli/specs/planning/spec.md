## ADDED Requirements

### Requirement: Planning chat inside the factory CLI
When interactive planning uses the chat UI, the factory SHALL hold the conversation in its own terminal session and SHALL NOT hand the terminal to the harness's interactive program. Each non-empty user line SHALL be sent as one non-interactive harness turn that continues the same harness session. The agent's reply text SHALL be written to the factory's output as it arrives, and a working indicator SHALL be shown while a turn runs.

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
- **THEN** each part is written to the factory's output before the turn finishes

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
