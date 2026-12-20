# Spec Delta

## Purpose

Provides small, well-tested string helpers so callers do not each reimplement slug and truncation logic.

## ADDED Requirements

### Requirement: Slugify text
The system SHALL convert text into a lowercase, hyphen-separated slug containing only letters and digits.

#### Scenario: Punctuation and case
- **WHEN** slugify is called with "Hello, World!"
- **THEN** it returns "hello-world"

#### Scenario: Surrounding separators
- **WHEN** slugify is called with "  --Hi--  "
- **THEN** it returns "hi"

### Requirement: Truncate by words
The system SHALL shorten text to at most N words and append an ellipsis when it was shortened.

#### Scenario: Text longer than the limit
- **GIVEN** the text "one two three four"
- **WHEN** truncate_words is called with a limit of 2
- **THEN** it returns "one two..."

#### Scenario: Invalid limit
- **WHEN** truncate_words is called with a limit of 0
- **THEN** it raises a ValueError

## REMOVED Requirements

### Requirement: Legacy slug helper
**Reason**: Replaced by slugify.
**Migration**: Call slugify.
