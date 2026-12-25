## ADDED Requirements

### Requirement: The reviewer rejects only for the task and its scenarios
The reviewer's core prompt layer SHALL tell it to judge the diff against the work the input describes and that work's scenarios. It SHALL tell it to reject only when that work or a covered scenario is not met, the changed code has a defect or security problem, or the diff adds a file or mechanism the plan does not name. It SHALL tell it to put any other point in `concerns`, and to name the task line, scenario or file that each rejection rests on.

#### Scenario: Scope guidance in the core layer
- **WHEN** the prompt for the review phase is assembled
- **THEN** its core layer lists the reasons for rejecting, says other points go in `concerns` and says a rejection names the task line, scenario or file it rests on

#### Scenario: Replacement prompt keeps the guidance
- **WHEN** a replacement role prompt is in use for the review phase
- **THEN** the core layer still contains the same guidance
