## ADDED Requirements

### Requirement: The tester's directory carries the worktree's dependencies
When the factory cuts the tester's directory for a parallel task, it SHALL link the worktree's `node_modules` into it when the worktree has one, so the pinned commands in the red check can run the installed tools. The link SHALL NOT be committed in the directory.

#### Scenario: Dependencies installed by setup
- **WHEN** the setup command has installed `node_modules` in the worktree and a parallel task starts
- **THEN** the tester's directory links it and the pinned commands in the red check find the installed tools

#### Scenario: No dependencies in the worktree
- **WHEN** the worktree has no `node_modules`
- **THEN** the tester's directory is cut without one and nothing is linked

### Requirement: A missing tool in the red check is reported as missing dependencies
When a pinned command fails in the red check because a tool or command it needs is not found, the run SHALL stop for a person as an environment error whose reason says that a tool the command needs is missing from the tester's directory and that the plan's setup command is where dependencies are installed. The reason SHALL be fixed text, and the command's output SHALL go to an evidence file only.

#### Scenario: Tool not found
- **WHEN** a pinned command fails in the red check with `command not found` or `: not found`
- **THEN** the run stops for a person with the reason naming the command, the missing tool in the tester's directory and the plan's setup command

#### Scenario: Reason carries no output
- **WHEN** the run stops for a missing tool
- **THEN** the trace holds the fixed reason only, and the last line of the output is in the evidence file
