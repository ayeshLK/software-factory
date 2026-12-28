# Spec Delta

## ADDED Requirements

### Requirement: A resume that cannot prompt does not print the coder's text
As an exception to showing the kept text in the stop message, `resume --no-prompt` SHALL NOT print it, since its output is saved to a file when the dashboard runs it. It SHALL still print the line that names the evidence file, and say to read the text with `software-factory status <run>`.

#### Scenario: Reply
- **GIVEN** a run carried on by `resume --no-prompt`
- **WHEN** it stops after the coder replied
- **THEN** its output holds the label line naming the evidence file and the `status` command, and none of the reply

#### Scenario: Error of a failed step
- **GIVEN** a coder whose last step fails with an error
- **WHEN** `resume --no-prompt` stops
- **THEN** its output holds none of the error's text

#### Scenario: Other commands
- **WHEN** `status`, `run`, `approve`, a prompting `resume` or `watch` shows the stop
- **THEN** the text is shown as before
