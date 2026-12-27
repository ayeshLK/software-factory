# Spec Delta

## ADDED Requirements

### Requirement: Whose comments a round considers
A round SHALL consider unhandled review comments, review summaries and conversation comments, except resolved threads and the factory's own posts. With the trusted setting it SHALL consider only people with write access and GitHub App bots.

#### Scenario: Everyone when configured
- **WHEN** a person without write access comments and the setting is everyone
- **THEN** the comment is considered

#### Scenario: Trusted by default
- **WHEN** no setting is configured and a person without write access comments
- **THEN** no round starts for that comment and no agent sees it

#### Scenario: Factory's own reply
- **WHEN** the only new comment is one the factory posted
- **THEN** no round starts

#### Scenario: Copied marker
- **WHEN** another account posts a comment containing the factory's marker
- **THEN** the comment is not treated as the factory's own

## REMOVED Requirements

### Requirement: Which comments are considered
**Reason**: Its scenarios describe everyone as the default; the default is now trusted commenters.
**Migration**: Replaced by "Whose comments a round considers". Set `followUp.comments` to `everyone` for the old behavior.
