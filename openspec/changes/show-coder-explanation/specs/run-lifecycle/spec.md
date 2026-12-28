## ADDED Requirements

### Requirement: Last coder step kept at a stop
When a plan task, follow-up round or follow-up base merge moves the run to awaiting human for any reason but a budget, the factory SHALL keep the reply of that work's last coder step, or its error when the step failed. It SHALL be in `evidence/<task>-coder-last.txt` under the run directory, where `<task>` is the task id, `follow-up` or `follow-up-merge`. When no coder step ran, or the factory cancelled the last one, nothing SHALL be kept.

#### Scenario: Retries used up
- **GIVEN** a coder that gives a different reply in each attempt of task 1.1
- **WHEN** the task uses up its retries
- **THEN** `evidence/1.1-coder-last.txt` holds the reply of the last attempt and none of the earlier ones

#### Scenario: Follow-up round uses up its retries
- **GIVEN** a follow-up round whose coder replies in each attempt
- **WHEN** the round reaches its retry limit
- **THEN** `evidence/follow-up-coder-last.txt` holds the last reply, and `status` shows it

#### Scenario: Base merge uses up its retries
- **GIVEN** a follow-up base merge whose coder replies but leaves conflicts unresolved in each attempt
- **WHEN** the merge reaches its retry limit
- **THEN** `evidence/follow-up-merge-coder-last.txt` holds the last reply, and `status` shows it

#### Scenario: Another stop of a task
- **GIVEN** a task whose coder replied and whose reviewer asks for tests a second time
- **WHEN** the run stops for a person
- **THEN** the coder's reply is kept, and the stop message and `status` show it

#### Scenario: No coder step ran
- **WHEN** a task uses up its retries in the tester's step, before any coder step
- **THEN** no coder file is written, and the stop message and `status` have no line about the coder's last step

#### Scenario: Coder step cancelled
- **GIVEN** a task built in parallel whose coder step is cancelled because the tester used up the retries
- **WHEN** the run stops for a person
- **THEN** no coder file is written, and the stop message and `status` have no line about the coder's last step

#### Scenario: Budget stop
- **GIVEN** a follow-up round in which a coder step has replied
- **WHEN** the call budget runs out and the round waits for a person
- **THEN** no coder file is written, and `status` has no line about the coder's last step

### Requirement: Last coder step shown to the person
The stop message and `software-factory status <run>` SHALL show the kept text while the run waits on that stop, after a label line and with every line of the text indented by two spaces. The label SHALL name the evidence file and say whose words follow. Text longer than 1,500 characters SHALL be cut to its first 1,500, followed by a line saying it was cut and that the file holds the rest.

#### Scenario: Reply labelled as a claim
- **WHEN** a run stops after the last coder step of task 1.1 replied
- **THEN** the stop message and `status` both show the line `the coder's own claim, not checked by the factory (evidence/1.1-coder-last.txt):` followed by the reply, indented

#### Scenario: Failed step labelled as an error
- **GIVEN** a coder whose last step of task 1.1 fails with the error `codex timed out`, after an earlier attempt that replied
- **WHEN** the run stops because the retries are used up
- **THEN** the stop message and `status` show the line `the error of the coder's last step (evidence/1.1-coder-last.txt):` followed by the error, and show neither the earlier reply nor the claim label

#### Scenario: Empty reply
- **WHEN** a run stops after the coder's last step succeeded with a reply that is empty or only whitespace
- **THEN** the stop message and `status` show the line `the coder's last step gave no reply`, and no coder file is named

#### Scenario: Long reply is cut
- **GIVEN** a reply of 5,000 characters
- **WHEN** the run stops and `status` is run
- **THEN** both show the first 1,500 characters and a line saying the text was cut, and the evidence file holds all 5,000

#### Scenario: Beside the reason of the judge
- **GIVEN** failed checks for which the judge cannot tell who is at fault
- **WHEN** the run stops to ask the person
- **THEN** the stop message and `status` show the judge's reason, the `approve --fault` command and the coder's reply under its label

#### Scenario: Evidence file missing
- **GIVEN** a stopped run whose coder file was deleted
- **WHEN** `status` is run
- **THEN** it succeeds, and shows the label line followed by a line saying the file is missing

### Requirement: Last coder step belongs to one stop
The factory SHALL stop showing the kept text once the run leaves the stop it belongs to. When a person names the fault and the task carries on with its kept work, a later stop before another coder step SHALL show the earlier text again.

#### Scenario: Rejected run
- **GIVEN** a stopped run that shows the coder's reply
- **WHEN** the run is rejected and `status` is run
- **THEN** the reply and its label are not shown, and the evidence file still exists

#### Scenario: Task started again
- **GIVEN** a stopped run that shows the coder's reply
- **WHEN** it is approved without a fault, and the task stops again before any coder step has run
- **THEN** neither the stop message nor `status` shows the earlier reply

#### Scenario: Stopped again on kept work
- **GIVEN** a run that stopped to ask who is at fault and showed the coder's reply
- **WHEN** it is approved with `--fault test`, and it stops again before another coder step has run
- **THEN** the stop message and `status` show that same reply
