# pr-watcher Specification

## Purpose

Defines how runs with an open pull request are enrolled and watched across all of a user's repositories, so follow-up work is noticed without anyone remembering which repository or run to check.

## Requirements

### Requirement: Runs enrol when their pull request opens
When a run opens its pull request, the factory SHALL enrol the run for watching in a per-user list, unless follow-up is disabled in the configuration. If no watcher is running, the factory SHALL say how to start one.

#### Scenario: Enrolled by default
- **WHEN** a run opens its pull request and the configuration does not mention follow-up
- **THEN** the run is in the user's watch list

#### Scenario: Follow-up disabled
- **WHEN** a run opens its pull request and the configuration disables follow-up
- **THEN** the run is not in the watch list

#### Scenario: Reminder to start the watcher
- **WHEN** a run is enrolled and no watcher is running
- **THEN** the output names the `watch` command

### Requirement: One watcher follows runs in every repository
The factory SHALL provide a `watch` command that follows every enrolled run of the user, whatever repository it is in and wherever the command is started, using each run's own repository configuration. With `--once` it SHALL make one pass and exit.

#### Scenario: Runs in two repositories
- **WHEN** runs from two repositories are enrolled and the watcher makes a pass from a directory outside both
- **THEN** both pull requests are checked

#### Scenario: Single pass
- **WHEN** a person runs `watch --once`
- **THEN** each enrolled run is checked once and the command exits

#### Scenario: Second watcher refused
- **WHEN** a watcher is running and another one is started
- **THEN** the second one refuses and says that a watcher is already running

### Requirement: Checking a pull request uses no agent
The watcher SHALL decide whether a pull request needs work from facts read from the host, and SHALL make no agent call for a pull request that has no new comment and no conflict with its base.

#### Scenario: Nothing new
- **WHEN** a pull request has no unhandled comment and no conflict
- **THEN** no agent runs and the run stays done

#### Scenario: Mergeability not known yet
- **WHEN** the host has not yet worked out whether the pull request conflicts
- **THEN** no conflict is assumed and the run is checked again at the next pass

### Requirement: Comments settle before work starts
The watcher SHALL start work on comments only when the newest unhandled one is older than the configured settle time.

#### Scenario: Review still in progress
- **WHEN** the newest unhandled comment is younger than the settle time
- **THEN** no round starts

#### Scenario: Review settled
- **WHEN** the newest unhandled comment is older than the settle time
- **THEN** one round starts that covers the unhandled comments

### Requirement: One round at a time
The watcher SHALL work on at most one run at a time, and the factory SHALL NOT let two processes work on the same run at once.

#### Scenario: Two pull requests need work
- **WHEN** two enrolled runs need a round in the same pass
- **THEN** the second round starts only after the first has ended

#### Scenario: Run in use by another process
- **WHEN** a person approves a run while another process is working on it
- **THEN** the command refuses and says the run is in use

### Requirement: Finished pull requests leave the list
The watcher SHALL stop following a run when its pull request is merged or closed. A run that was waiting for a person in a follow-up round SHALL then return to done.

#### Scenario: Pull request merged
- **WHEN** an enrolled run's pull request is merged
- **THEN** the run leaves the watch list and is not checked again

#### Scenario: Merged while a round waits for a person
- **WHEN** a pull request is merged while its run awaits a person in a follow-up round
- **THEN** the run returns to done and its plan can be archived, whether or not a watcher is running

### Requirement: One failing run does not stop the others
When a run cannot be checked or worked on, the watcher SHALL report it and continue with the other runs. After three failed attempts in a row at the same round, the run SHALL wait for a person.

#### Scenario: Repository missing
- **WHEN** an enrolled run's repository no longer exists
- **THEN** the watcher reports the run and still checks the others

#### Scenario: Host unreachable
- **WHEN** the host cannot be read
- **THEN** the run is unchanged and is checked again at the next pass

#### Scenario: Round keeps failing
- **WHEN** the same round fails unexpectedly three times in a row
- **THEN** the run awaits a person with the last error

### Requirement: Stopping and restarting the watcher loses nothing
When the watcher is stopped during a round, it SHALL stop the agent or command it is running and exit. The next watcher SHALL continue the interrupted round and pick up comments made in between.

#### Scenario: Stopped during a round
- **WHEN** the watcher is stopped while the coder is working and is started again
- **THEN** the round continues, and nothing is pushed or replied to twice

#### Scenario: Comments made while stopped
- **WHEN** a comment was made while no watcher was running
- **THEN** the next watcher handles it

### Requirement: Follow-up settings are configurable
The configuration SHALL let a user or project enable or disable follow-up and set the check interval, the settle time, the number of rounds and whose comments count. Where the project sets one less strictly than the user, the plan gate SHALL list it as a loosening.

#### Scenario: Defaults
- **WHEN** the configuration has no follow-up section
- **THEN** follow-up is enabled with a five-minute interval, a ten-minute settle time, three rounds and comments from trusted commenters only

#### Scenario: Disabled after enrolment
- **WHEN** follow-up is disabled after a run was enrolled
- **THEN** the watcher starts no round for that run

#### Scenario: Project loosens a follow-up setting
- **WHEN** the user's file accepts trusted commenters only and the project's file accepts everyone
- **THEN** the plan gate lists the setting as a loosening
