# Spec Delta

## ADDED Requirements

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
