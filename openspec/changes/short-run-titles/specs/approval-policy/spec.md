# Spec Delta

## ADDED Requirements

### Requirement: A missing title is asked for at plan approval
When a person approves a plan in the terminal and the plan files, as they stand then, hold no usable title, the prompt SHALL ask `Title for this run (up to 100 characters, Enter to skip): `. It SHALL ask again after a title that is too long. An empty answer or closed input SHALL skip the title, and SHALL NOT undo the approval.

#### Scenario: Title typed at approval
- **GIVEN** a plan without a title at the plan gate
- **WHEN** the person answers `y` and then `Add a slugify helper`
- **THEN** the run is approved with the title `Add a slugify helper`, and the plan files are unchanged

#### Scenario: Typed title too long
- **WHEN** the person types a title of 101 characters and then `Add a slugify helper`
- **THEN** the output says that the title has 101 characters and the limit is 100, the question is asked a second time, and the second title is used

#### Scenario: Title skipped
- **WHEN** the person answers `y` and then presses Enter, or the input closes after `y`
- **THEN** the run is approved and has no title

#### Scenario: Usable title in the plan
- **WHEN** a plan with a usable title is approved
- **THEN** no title is asked for

#### Scenario: Title fixed while the prompt waits
- **GIVEN** a plan without a title at the plan gate
- **WHEN** the person writes a usable title in `proposal.md` and then answers `y`
- **THEN** no title is asked for and the run gets the title from the file

#### Scenario: Plan rejected
- **WHEN** the person does not approve a plan without a title
- **THEN** no title is asked for

### Requirement: The approved title is saved with the run
Approving a plan SHALL save its title with the run, as the plan files hold it at that moment, or else the title typed at the prompt. A run SHALL have no title before its plan is approved. The title SHALL NOT be written to the run trace.

#### Scenario: Title edited at approval
- **GIVEN** a plan titled `Add a slugify helper` at the plan gate
- **WHEN** the person changes the title in `proposal.md` to `Add slugs to page links` and approves
- **THEN** the run's title is `Add slugs to page links`

#### Scenario: Waiting for approval
- **WHEN** a run with a titled plan awaits plan approval, or its plan is rejected
- **THEN** the run has no title

#### Scenario: Title kept out of the trace
- **WHEN** a plan with a title is approved
- **THEN** no event in the run's trace contains the title

#### Scenario: Older run
- **WHEN** a run stored without a title by an earlier version is loaded
- **THEN** it loads and has no title
