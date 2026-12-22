## ADDED Requirements

### Requirement: Pull request text is drafted by the publisher
After the final checks pass and before the ship request is made, the factory SHALL ask the publisher for a pull request title and description, giving it the plan and the repository's own conventions (such as AGENTS.md, CONTRIBUTING.md and a pull request template) as data. The facts in the description (verification results and effective risk) SHALL be written by the factory, not the publisher.

#### Scenario: Draft follows the repository
- **WHEN** a repository documents its pull request title convention and a run reaches shipping
- **THEN** the pull request opens with the publisher's title and a description that includes the factory's verification and risk facts

#### Scenario: Facts are not the model's
- **WHEN** the publisher's description claims a verification result
- **THEN** the pull request still shows the results the factory measured

### Requirement: Pull request text is validated
The factory SHALL accept a drafted title only if it is one line, not empty, at most 100 characters, without surrounding spaces and without a breaking-change marker, and only if it matches the project's `pullRequest.titlePattern` when one is set. A draft with a breaking-change marker in the description SHALL be rejected too. An invalid draft SHALL be sent back once with the problem named.

#### Scenario: Invalid title is sent back once
- **WHEN** the first draft fails validation
- **THEN** the publisher is asked once more with the reason, and a valid second draft is used

#### Scenario: Breaking-change marker
- **WHEN** a draft title contains `!` before the colon or the description contains `BREAKING CHANGE`
- **THEN** the draft is rejected, because only a person may declare a breaking change

#### Scenario: Title pattern
- **WHEN** `pullRequest.titlePattern` is set and the drafted title does not match it
- **THEN** the draft is rejected with the pattern named

### Requirement: Pull request text falls back
If the publisher step fails, is out of budget, or its second draft is invalid, the factory SHALL open the pull request with the title `chore: <plan name>` and the factory-written description, and SHALL say in the description and the run output that the text was not drafted. A failed publisher SHALL NOT stop shipping.

#### Scenario: Publisher fails
- **WHEN** the publisher step fails or stays invalid
- **THEN** the pull request opens with the fallback title and a note that the text was not drafted

### Requirement: The factory alone opens the pull request
Only the factory SHALL push the branch and create the pull request, after the approval policy is satisfied. The run trace SHALL record whether the publisher ran, how many drafts it took, whether the fallback was used and the length of the title, and SHALL NOT record the text.

#### Scenario: Trace holds metadata only
- **WHEN** a run ships
- **THEN** the trace has a pull-request-text event with the outcome, draft count and title length, and no title or description text

### Requirement: Archive pull request title is fixed
The factory SHALL title the archive pull request `docs(openspec): archive <change>` and SHALL NOT ask an agent for it.

#### Scenario: Archive title
- **WHEN** the factory opens the archive pull request for a plan named `add-thing`
- **THEN** its title is `docs(openspec): archive add-thing`
