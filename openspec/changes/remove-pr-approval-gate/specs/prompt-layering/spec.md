## MODIFIED Requirements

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
