# claude-runner

R1-04 thirty-role Claude Code runtime adapter + M3 evidence cycle.

## Opt-in Anthropic HTTP reasoning

Set `WORKSOCIAL_MODEL_TRANSPORT=anthropic_http`, explicitly select
`WORKSOCIAL_ANTHROPIC_MODEL` (or the runner's `defaultModelId`), and provide
`ANTHROPIC_API_KEY` through environment/secrets. No Claude CLI installation or
login is needed for this transport. Node 20 built-in fetch sends Messages requests
only to `https://api.anthropic.com/v1/messages`, without tools or redirects.
No provider request is made merely by checking configuration.

`await runner.getExecutionStatus()` returns `{ transport, configured, reason }`.
For HTTP, configured means credential and model configuration are present, **not**
that provider access, model availability, or billing has been verified. Invalid or
missing HTTP configuration fails closed without CLI/fixture fallback. The
unconfigured default remains the existing CLI/fixture selection.
`forceFixture` and `WORKSOCIAL_CLAUDE_FIXTURE=1` prevent paid execution;
combining fixture forcing with `requireLive` fails instead of reporting success.

HTTP results use `live_api`, never `live_cli`. Full role contracts, compiled
trust-labeled evidence, envelope objectives, and exact review bindings enter the
prompt. Validated optional `deliverables` carry `{artifactId,kind,title,content}`
drafts, defaulting to `[]` when absent. A25 is asked for a `review_verdict`
deliverable containing exact binding pins and an explicit boolean; model status,
confidence, and summary never authorize effects.

HTTP token usage is **not** a provider invoice. Costs remain `unknown` (the
numeric placeholder 0 is not spend), with the full reservation held after any
dispatched call, including failures/timeouts, until external reconciliation.
There is no hard-dollar provider cap implied by a reservation. Requests are
bounded to 8192 output tokens and the role's output-byte limit; caller budget
approval, model pricing checks and controlled test limits remain necessary.
Pre-dispatch configuration failures release the unused reservation.
`RoleJobRequest.signal` cancels HTTP calls; deadlines abort the actual fetch.
Provider error bodies and network error details are discarded, not logged.

## Real in this slice

- Role job queue with bounded concurrency (default 4)
- Pinned CLI flag allow-list; **permission bypass flags always refused**
- Structured output validation
- Timeouts / budget reservation + settlement hooks
- **Fixture/offline mode** when CLI absent or `WORKSOCIAL_CLAUDE_FIXTURE=1`; the API's legacy role routes always force it
- Independent review / recursion gates via `@worksocial/domain`
- **M3 input-package compiler path** (`runEvidenceCycle`): trust-labeled evidence, writer citations, separate A25 review binding
- Offline fake adapter (deterministic, zero spend) — never silent fixture SUCCESS when `requireLive=true`

## Stub / NOT_WIRED

- Live Claude Code fleet on a pinned host binary (optional when CLI is installed and fixture forcing is off)
- Temporal cluster activities (LOCAL_DURABLE missions live in `workflow-worker`; Temporal remains NOT_WIRED)

Not production-activated. No blanket `--dangerously-skip-permissions`. External effects: none.
