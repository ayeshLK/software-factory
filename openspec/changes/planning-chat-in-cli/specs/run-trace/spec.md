## ADDED Requirements

### Requirement: Planning chat metadata
For a planning step that used the chat UI, the trace SHALL record the planning UI used, the number of turns, the session reference, and each turn's tokens, cost and duration where the harness reported them. It SHALL NOT record the text of user messages, agent replies or gate feedback.

#### Scenario: Chat recorded as metadata
- **WHEN** a planning chat of three turns finishes
- **THEN** the trace records the planning UI `chat`, a turn count of three, the session reference and per-turn token and cost figures

#### Scenario: No message content in the trace
- **WHEN** the user types a message containing a distinctive marker string during the planning chat
- **THEN** no event in the run's trace contains that marker string
