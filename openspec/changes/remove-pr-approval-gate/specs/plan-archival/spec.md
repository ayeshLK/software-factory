## MODIFIED Requirements

### Requirement: Archive pull request is opened, never merged
The factory SHALL open a pull request containing the archive without asking anyone to approve it, and SHALL NOT merge it.

#### Scenario: Archive succeeds
- **WHEN** the plan has been archived on the new branch
- **THEN** a pull request is opened without an approval request and left for a person to merge
