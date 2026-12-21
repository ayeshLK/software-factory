# Design

## Context

The foundation design (D2) made run state a persisted state machine with the CLI as a thin client, so that "a later UI or daemon is another client of the same engine". Its open questions list "UI/control-plane mode and its approval channels" as unbuilt. Everything a control plane needs to *show* already exists on disk: `RunStore` (`.git/factory/runs/<id>/run.json`), the event log (`events.jsonl`, metadata only by construction) and `trace/report.ts` (`aggregate`, used by `report --all`).

Constraints that shape this first version:
- The factory currently contains no network code at all, enforced by lint (`no-restricted-imports` for `http`, `net`, ... outside `src/platform`; `fetch` banned) and by the "local by default" test in `test/trace.test.ts`. The spec says "No network use of its own".
- Safety invariants (AGENTS.md): approval comes from policy and people, never a model; the trace holds metadata only; runs never merge.
- Only `zod` as a runtime dependency; dependencies need a clear need.

## Goals / Non-Goals

**Goals:**
- `software-factory serve` gives a live, browser view of a repository's runs: state, reason, task progress, calls, cost, pull request link, and which runs wait for a person.
- No new trust surface beyond reading metadata that `status`/`report` already print, and only to the person who started the server.
- Reuse the engine's own readers (`RunStore`, event parsing, `aggregate`) so the CLI and the control plane cannot disagree.

**Non-Goals (later changes):**
- Approving, rejecting, resuming or starting runs from the browser (a web `ApprovalChannel`). This needs identity of the approving person, CSRF protection and a long-lived driver process; it deserves its own change and higher scrutiny.
- Multiple repositories in one server, a background daemon, remote access, TLS, authentication beyond the per-start token.
- Showing evidence, plans, diffs or session transcripts.
- A front-end framework or build step.

## Decisions

### C1. One loopback listener, in `src/platform/http.ts`
Node's built-in `node:http` is used; no dependency. It is imported only in `src/platform/http.ts`, which exposes a minimal `listen({ port, handler }) -> { port, close() }` bound to `127.0.0.1` (the host is not a parameter). Lint already lets `src/platform` import restricted modules; the lint rule and the source test are tightened so that among network modules only `node:http`, and only in that file, is allowed, while `fetch`, `https`, `http2`, `net`, `tls`, `dgram`, `dns`, `XMLHttpRequest` and `WebSocket` stay banned everywhere. The spec requirement is reworded from "no network use" to "no outbound network use; one loopback listener".
Alternative: a Unix domain socket. Rejected: browsers cannot connect to one, and the point is a dashboard.

### C2. Request handling is a pure function
`src/control-plane/server.ts` exports `handle(request: { method, path, headers }, ctx: { store, token, port }) -> { status, headers, body }`. It holds the routing, the host check, the token check and the method check, and is unit-tested without sockets. `startControlPlane({ store, port })` generates the token, wires `handle` to the platform listener, and returns `{ url, port, token, close }`. A handful of end-to-end tests open a real loopback socket through `node:http`'s client in `test/` (allowed in tests via the platform exemption list) to prove binding and headers.

### C3. Checks, in order
1. Method: only `GET`/`HEAD`, else 405.
2. Host: must equal `127.0.0.1:<port>` or `localhost:<port>`, else 403. Defends against DNS rebinding, since a token alone would not stop a rebinding page that somehow obtained it, and it is cheap.
3. Static routes `/` and `/app.js`: no token (they carry no data).
4. `/api/*`: `Authorization: Bearer <token>`, compared with `crypto.timingSafeEqual`, else 401. Query-string tokens are not accepted, so the token does not end up in history or logs.
5. Route: `/api/runs`, `/api/runs/<id>`, `/api/runs/<id>/events`, `/api/report`; anything else 404. A run id is looked up in `store.list()` by exact match before any path is built from it, so traversal is impossible by construction.
No `Access-Control-*` headers are ever sent. Every response carries `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`.

### C4. Token in the URL fragment
`serve` prints `http://127.0.0.1:<port>/#token=<hex>`. The fragment is not sent to the server, not logged, and not sent as a referrer. `app.js` reads it from `location.hash` and sends it as a bearer header. The token is 32 random bytes (`crypto.randomBytes`), new per start, held in memory only and never written to disk or the trace.

### C5. Dashboard as bundled strings
The page (`index.html`) and script (`app.js`) are TypeScript string constants in `src/control-plane/page.ts`, not files under `assets/`. This keeps them under the normal `//` license header check (assets only support markdown headers today) and needs no build step. The script uses `textContent` only (never `innerHTML` with data), polls `/api/runs` every 3 seconds, and shows a run's tasks and events on selection. CSP: `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`. No inline script.

### C6. Shared readers
`readEvents` moves from `src/cli.ts` to `src/trace/events.ts` (or similar) so `report` and the control plane parse events the same way. `/api/report` returns `aggregate(...)` over the same `RunData` the CLI builds. Run summaries are built by one function used by the API (and available to `status`).

### C7. `serve` command
Added to `COMMANDS` with usage `serve [--port <n>]`, default port 7420. `--port` must be an integer 0–65535, else a usage error (exit 2). There is no `--host` option; `parseArgs` is strict so `--host` is an unknown-option usage error. The command resolves the repository and store like other commands (no harness config is needed, so it works before `init`), prints the URL and a one-line note that it is read-only, then waits until SIGINT/SIGTERM and closes the server. For tests, `CliEnv` gains an optional hook (`onServe?: (s) => void` or a `signal: AbortSignal`) so a test can read the URL and stop the server without signals.

## Risk

high: adds the factory's first network listener and rewrites the "No network use of its own" safety requirement and its lint/test enforcement; a mistake (binding beyond loopback, missing token check, serving evidence) would expose run data to other local users or web pages. Mitigated by loopback-only binding, per-start token, host check, GET-only and metadata-only routes, each covered by tests.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license: `npm run license:check`
- deps: `npm run deps:check`
- specs: `openspec validate --specs --strict`

## Assumptions

- "Control plane for ai-software-factory/software-factory" means the UI/control-plane mode named in the foundation design's open questions, for this package (`@ai-software-factory/software-factory`), not a separate service or repository.
- An "initial version" should be read-only; browser approvals (a web `ApprovalChannel`) are a follow-up change because they touch the approval safety invariants.
- One server serves one repository, the one `serve` is started in (same `--repo` resolution as other commands).
- Loopback-only plus a per-start bearer token is sufficient access control for a local, single-user tool; other local users cannot read the token because it is only printed to the starting terminal.
- Default port 7420 is acceptable; `--port 0` picks a free port and is what tests use.
- Polling every few seconds is enough "live" for v1; no server-sent events or WebSockets (WebSocket stays banned).
- The dashboard needs no framework and no build step; plain DOM APIs are enough.
- Node's `node:http` server is acceptable under "no new dependencies"; the dependency list stays `zod` only.
- Existing tests that encode "no network code" (`test/trace.test.ts` "local by default") and the lint rule may be updated by this change because the spec requirement they enforce is modified here.
- Run ids in the store are safe to show in the dashboard (they already appear in CLI output and branch names).
- `serve` does not need a valid harness configuration, so it works in repositories that have runs but whose config later changed.
