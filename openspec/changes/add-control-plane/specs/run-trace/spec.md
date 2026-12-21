## MODIFIED Requirements

### Requirement: No network use of its own
The factory SHALL make no outbound network calls itself. Only the harness programs and the git remote it starts as separate programs MAY use the network. The only network code the factory SHALL contain is the control plane's inbound listener on the loopback interface, kept in a single platform module.

#### Scenario: Source inspection
- **WHEN** the factory's source is checked
- **THEN** it calls no outbound network API (no `fetch`, `XMLHttpRequest`, `WebSocket`, `net`, `tls`, `dgram`, `dns`, `https` or `http2` module), and the `http` module is imported by the platform's control-plane listener module and by no other file

#### Scenario: No network dependencies
- **WHEN** the package's runtime dependencies are checked
- **THEN** they are exactly `zod`

#### Scenario: Normal run opens no listener
- **WHEN** the factory's source is checked for callers of the platform's listener
- **THEN** the listener is started only by the control plane, and the control plane is started only by the `serve` command, so `run`, `resume` and `approve` open no listener
