## MODIFIED Requirements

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

## ADDED Requirements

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
