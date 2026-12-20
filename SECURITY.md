# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately, not in a public issue. Use the repository's **Security** tab and choose **Report a vulnerability** (GitHub private vulnerability reporting). Include what you found, how to reproduce it, and which version or commit you tested.

You can expect an acknowledgement within a week. This is a one-maintainer project, so fixes are made on a best-effort basis and the timeline depends on severity.

## Supported versions

The project is in early development. Only the latest release and the latest commit on `master` are supported.

## Scope

The factory runs coding agents and verification commands on your machine. Reports about the following are especially welcome:

- a way for prompt or configuration content to weaken a security boundary (the permission and policy checks are meant to hold even if an agent's instructions are compromised)
- secrets reaching an agent or a verification command when they were not allow-listed
- a run changing files outside its worktree, or merging or pushing where it should stop for a person
- content that should have been redacted appearing in an export or archive
