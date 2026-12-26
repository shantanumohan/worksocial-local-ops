# workflow-worker

## Consortium missions: FILE_JOURNAL

`createConsortiumMissionEngine` is a **single-process file journal**, not Postgres
or Temporal. The authenticated `/consortium/missions` API persists and fsyncs
mission creation before returning HTTP 202, then schedules work in the API process.
Do not run multiple API processes against the same journal directory.

The journal stores the task graph, immutable input revisions and actual content,
compiled role packages, exact results, output artifacts, local record references,
attempt history, and reported cost kind. Model-claimed output IDs cannot read
global artifacts: child inputs resolve only to authorized parent inputs, validated
engine-persisted parent deliverables, and trusted local evidence collection in the
same site/asset scope. Declared author output kinds, actual delegation depth,
fanout, cycles, role attempt limits, and a thirty-call cap (including A25) apply.
Fixture/live mode is pinned through all children and independent reviews.

After restart, unfinished work stays pending as `interrupted`; it never silently
retries a possibly billed provider invocation. Owner resume retries only unfinished
attempts within role limits. Completed tasks and completed A25 calls never rerun.
Provider exactly-once invocation is **not** guaranteed: an interrupted call may
already have produced an external charge, and retrying can incur another charge.
Cancellation prevents future children and local business-record materialization,
but cannot undo an already in-flight provider call.

Independent A25 review requires the exact bound structured verdict, not a success
summary. Rejection stays blocked. A completed A25 result without an explicit verdict
stays awaiting review; resume is not an approval or a new review. Interrupted A25
attempts can be explicitly retried; completed author work is reused.
Approved local drafts still require owner review and never trigger send/publish.

`POST /consortium/missions/:id/acknowledge` records the authenticated owner's
acceptance only when every pending review is the server-issued
`OWNER_REVIEW_REQUIRED` state with saved local draft records. Missing or rejected
A25 decisions cannot be acknowledged. The fsynced owner event completes those
local-review steps and permits remaining bounded reasoning to continue under the
same execution mode, scope, depth/fanout/call limits and cost reservations. It
never executes proposed external effects or approves content release.

The request body must be `{ "jobIds": [...] }`: 1–30 unique job-ID UUIDs, copied from
the mission view's `ownerReviewJobIds` (the exact awaiting job IDs, empty unless the
mission is ready for owner review). Malformed bodies return 400
`INVALID_ACKNOWLEDGEMENT`. A set that is not exactly the current awaiting set returns
409 `OWNER_REVIEW_CHANGED`, so an old acknowledgement can never accept a newly
reviewed child. Resending a set that is already recorded returns the current mission
unchanged, even while it is running or paused at a later review; it adds no event,
queues nothing and reruns nothing.

The consortium API has a separate live-capable runner; legacy role runs remain
fixture-default. New live work is rejected while live configuration is unavailable.
Configuration is not proof of provider access. A persistent cumulative 1000-minor
reservation gate conservatively holds unknown/estimated costs across restarts;
it is not a measured-spend claim or a provider-side billing hard limit. Reported
actual cost is retained as such. Unknown cost is never represented as free usage.
No dependencies or external orchestration services were added for this path.

Mission enqueue + durable local mission runtime (M2 / NEXT-10) + M3 evidence missions
+ Temporal SDK wiring for local durable orchestration.

## Temporal status

| Label | Meaning |
|---|---|
| `NOT_WIRED` | No reachable Temporal frontend (default honesty) |
| `READY_TO_BIND` | `TEMPORAL_ADDRESS` + SDK present; connection not proven |
| `TEMPORAL` | SDK connected to a reachable Temporal frontend |
| `LOCAL_DURABLE` | Postgres/file-backed mission workflow (no Temporal) |
| `FIXTURE` | Explicit fixture-only Temporal stub |

Probe: `probeTemporalBinding()` / `probeTemporalConnection()`.
Docs: `docs/product/temporal-binding.md`.
Compose: `deploy/temporal/docker-compose.yml`.

## Durable mission (LOCAL_DURABLE)

`createDurableMissionRuntime` / `createMemoryDurableMissionRuntime` /
`createPgDurableMissionRuntime`:

1. Enqueue workflow + job **before** effect ack
2. Claim lease
3. Accept effect (`ACCEPTED_PENDING`) via `@worksocial/persistence`
4. Optional review wait
5. Independent verify — **no second apply**
6. `resumeAfterRestart` after process death at effect boundaries

## Temporal mission (TEMPORAL)

`durableMissionWorkflow` + activities in `src/temporal/`:

1. Same effect boundary as LOCAL_DURABLE (idempotent `operationId`)
2. Worker polls task queue `worksocial-missions`
3. Activity stores: Postgres when `DATABASE_URL` set; memory only with
   `WORKSOCIAL_TEMPORAL_ALLOW_MEMORY=1`
4. Crash/restart proven via `@temporalio/testing` local server (`pnpm test:workflow`)
5. History replay via `Worker.runReplayHistory`
6. Live compose e2e (CI): `pnpm test:temporal-compose` against
   `deploy/temporal/docker-compose.yml` — API → Temporal → PG

API: `bindTemporalMissionEnqueue` injects `createTemporalMissionClient` when the
frontend is reachable so missions start Temporal workflows (not in-process Claude).

Supervisor: when `TEMPORAL_ADDRESS` is set, the `temporal-worker` slot runs
`src/temporal/worker-main.ts` instead of the stub heartbeat.

## Evidence mission (M3 / NEXT-12)

`createEvidenceMissionRuntime` / `createMemoryEvidenceMissionRuntime` on LOCAL_DURABLE.

Not production-activated. External effects: none. Live CMS/Zoho/GSC remain NOT_WIRED.
Does not claim R1 complete or 159 acceptance VERIFIED.

## Local role delegation

Non-Temporal mission enqueue dispatches validated typed task requests through
the bounded role runner. A01 → A12 executes in fixture mode and pauses for
independent review. The API records root and child run histories and returns
their parent links, objectives, depth and dispatch status.

The dispatcher is explicitly `IN_PROCESS`, `restartSafe=false`. It does not
apply proposals or create review verdicts. The Temporal effect workflow remains
separate from role reasoning. See
[`agent-consortium-wiring.md`](../../docs/product/agent-consortium-wiring.md)
for the thirty-role capability audit and remaining integration gates.
