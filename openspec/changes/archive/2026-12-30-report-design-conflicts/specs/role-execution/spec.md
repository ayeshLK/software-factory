# Spec Delta

## ADDED Requirements

### Requirement: The coder is told how to report a conflict
For a plan task, the coder's core prompt layer SHALL tell it that when a review comment asks for a change that contradicts the plan's `design.md`, it leaves the code as it is and replies with `CONFLICT: design.md, "<line>"`, copying one whole line exactly. For a follow-up round the layer SHALL leave this out.

#### Scenario: Plan task
- **WHEN** the coder's system prompt is built for a plan task, also with a replacement role prompt
- **THEN** its core layer holds the form of the report and says to change no code with it

#### Scenario: Follow-up round
- **WHEN** the coder's system prompt is built for a follow-up round
- **THEN** it does not mention the report

### Requirement: The reviewer has a reconsider phase
The reviewer role SHALL have a reconsider phase that is read-only. Its core layer SHALL tell it to withdraw a request that contradicts the quoted design line, to insist only when the work cannot be accepted without the change, and to list every other reason to reject apart from the contested request.

#### Scenario: Reconsider prompt
- **WHEN** the prompt for the reconsider phase is assembled, also with a replacement role prompt
- **THEN** its core layer names both answers and the reply's form, and keeps the review phase's reasons for rejecting

#### Scenario: Shown to a person
- **WHEN** a person runs `prompts show reviewer.reconsider`
- **THEN** the assembled prompt is printed
