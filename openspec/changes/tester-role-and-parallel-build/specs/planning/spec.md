## MODIFIED Requirements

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

## ADDED Requirements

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

