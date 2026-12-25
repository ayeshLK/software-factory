## ADDED Requirements

### Requirement: The coder is told to stay within its task
The coder's core prompt layer SHALL tell it to do the task and nothing else: to add no file, module or mechanism that the plan does not name, to leave out hardening that the task and its scenarios do not ask for, and to leave unrelated files out of its changes. It SHALL tell it that a "Not in this task" sentence in the task is binding.

#### Scenario: Scope guidance in the core layer
- **WHEN** the coder's system prompt is built, for a task or for a follow-up
- **THEN** it contains the guidance and a prompt file cannot remove it
