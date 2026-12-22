## ADDED Requirements

### Requirement: Ship request shows the pull request text
The ship request SHALL show the proposed pull request title and description, so the person approving shipping approves the actual text. The text SHALL NOT influence the decision, the risk or the policy.

#### Scenario: Person sees the title
- **WHEN** a run asks a person to approve shipping
- **THEN** the request includes the proposed title and the start of the description

#### Scenario: Text does not change policy
- **WHEN** the proposed text mentions a low risk or an approval
- **THEN** the effective risk and the required approvals are unchanged
