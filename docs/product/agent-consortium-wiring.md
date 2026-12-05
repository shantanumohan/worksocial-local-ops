# Thirty-agent consortium: current wiring and remaining gates

Status: December 5, 2026. This describes the local consortium build, including
the durable mission, HTTP model transport, workflow bridge, manual inbox intake,
and owner acknowledgement implementations. It is not a claim that the full app
is production-ready or that thirty business-tool integrations are complete.

All thirty roles have registered contracts, typed inputs/outputs, and bounded
reasoning/artifact execution. Four roles currently materialize local business
records: A13, A26, A27, and A28. A25 separately reviews their exact proposals.
The remaining roles can reason over supplied, compatible evidence and emit
validated artifacts/tasks; their intended service seams are not automatically
available as tools.

## What works locally

### Durable bounded missions and immutable artifacts

The `/consortium/missions` API uses a **FILE_JOURNAL** engine. It persists mission
identity, input references, task graph, parent/child lineage, attempts, results,
review-hook state, and output references. Creation is acknowledged only after
persistence. Repeated identical create keys coalesce; conflicting bodies are
rejected. An authenticated mission-scoped artifact read route exposes the actual
saved draft bytes, not only a model summary or a claimed output ID.

The journal is a single-process, file-backed snapshot with atomic replacement
and filesystem synchronization. It is not a distributed scheduler or a
Temporal-cluster implementation. Completed tasks and artifact revisions survive
restart. Unfinished calls/hooks are marked interrupted and require explicit
owner resume; the system does not promise exactly-once provider invocation.
Unknown outcomes and costs remain visible rather than being labeled success.
Storage failures fail closed.

Child tasks inherit site, asset, policy, grant context, source revision, and
pinned execution mode. The engine enforces issuer, input scope, actual depth,
ancestor-cycle, role fanout, retry, and thirty-step graph limits; auxiliary A25
reviews also consume graph capacity. Downstream references resolve to persisted
artifacts and declared author output kinds. Model-claimed IDs or relabeled
fixtures do not establish evidence or authority.

Specialist evidence collection preserves the original owner objective and raw
owner evidence separately from the model's delegated objective. Scoped app
records and missing-evidence states are included where supported. Supplied text,
local snapshots, and generated drafts remain untrusted evidence; collection
does not register claims as verified facts or synthesize grants.
Each job supplies a stable context identity for its snapshot, so independent
goals on the same site/asset/role do not overwrite one another's owner context.
Changes within the same job still invalidate the old evidence revision;
materialization also rechecks the actual scoped article, facts, and
conversation rather than trusting an unchanged context artifact alone.

Cancellation prevents subsequent scheduling. The workflow hook checks
cancellation again after awaited A25 review and before synchronous local-record
materialization. Completed work is not rerun merely because the API restarted.

### Explicit HTTP model transport, not verified provider access

Live reasoning can use Anthropic HTTP when explicitly configured with
`WORKSOCIAL_MODEL_TRANSPORT=anthropic_http`, a selected
`WORKSOCIAL_ANTHROPIC_MODEL` (or runner `defaultModelId`), and
`ANTHROPIC_API_KEY` supplied through environment/secrets. This transport does
not require a Claude CLI login. Its execution label is `live_api`, not
`live_cli`. Fixture mode is explicit; required-live execution cannot silently
fall back to a successful fixture run.

Configuration readiness means only that the required configuration is present.
It does not verify the credential, model availability, provider billing, or a
successful live request. Live-provider verification for this build remains
pending credential availability; no actual live model calls or external
provider writes were observed in this implementation/test pass.

HTTP calls are deadline-, response-byte-, and output-token-bounded and expose
no model tools. The consortium's persistent reservation ledger holds unknown
live costs across restart, including uncertain failures. HTTP token usage and
a numeric zero placeholder are not a provider invoice or evidence of zero
spend. Unknown reservations require reconciliation. The local reservation
limit is not a provider-enforced hard-dollar spending cap.

### Content drafts and manually entered inbox work

The workflow bridge connects these meaningful local paths:

| Role | Actual scoped input | Persisted local result after explicit A25 approval | Not authorized by this result |
|---|---|---|---|
| A13 Content Writer | Owner objective/evidence, selected article and its cited local facts when present | Canonical article in DRAFT state and its campaign; exact typed draft content | Article QA approval, CMS publication, distribution |
| A26 Inbox Triage | Selected existing conversation and messages | Triage handoff record | Ownership transfer, send permission, webhook/provider synchronization |
| A27 After-Hours Concierge | Selected conversation/messages and scoped cited facts | Unqueued concierge reply draft bound to the conversation version | Customer send, delivery claim, booking confirmation |
| A28 Qualification/Booking | Selected conversation/messages and available scoped facts | Lead qualification/handoff record for owner follow-up | CRM lead creation/update or booking/reservation |

Inbox inputs need not be fixtures. Administrator- and CSRF-protected
`POST /inbox/manual-entry` accepts an actual owner-entered customer message,
validates bounded fields, and calls `InboxService.ingestInbound` with
`fixtureOnly:false`. The `manual:<idempotencyKey>` thread/message namespace
preserves its source; the response states `source:"manual_entry"` and
`externalEffects:"NONE"`. Identical retries return the original IDs, including
after restart or human takeover. Conflicting reuse returns 409.

Manual entry is not provider-import evidence. It creates no webhook event,
external delivery receipt, outbound message, CRM record, booking, policy, or
capability grant. The UI labels it as owner-entered rather than synchronized.
The bridge never fabricates a missing conversation.

### Independent review and separate owner acknowledgement

A25 runs as a separately journaled role job. Its `review_verdict` deliverable
must contain an explicit approval boolean and exact binding ID, proposal ID,
proposal revision, proposal checksum, evidence-package digest, and reason.
Model status, summary, or self-confidence alone never counts as approval.
The binding covers the persisted author output and exact evidence revisions.
Self-review, rejected verdicts, invalid pins, stale output/evidence, and changed
conversation state fail closed before local materialization.

The bridge does not overlay a simulated approving verdict on fixture output.
A successful fixture run with no explicit verdict pauses for review.
Completed missing-verdict/rejected reviews are not rerun to seek approval.
Transient or interrupted auxiliary calls are journaled by the engine; explicit
bounded resume uses a new attempt identity without rerunning completed authors.

The durable mission implementation also provides
`POST /consortium/missions/:missionId/acknowledge`. Server readiness guards
restrict this to a clean `OWNER_REVIEW_REQUIRED` state with saved reviewed local
records. The acknowledgement records the authenticated owner's identity and
local-review scope, and can continue bounded pending reasoning without
rerunning accepted authors. It cannot bypass missing/rejected A25 review,
authorize a send/publish/booking, or grant production capabilities. Owner
acceptance is separate from model review and from any future release gate.

## Capability audit

The intended outputs below come from the role registry. “Reasoning/artifacts”
means execution over actual supplied compatible evidence, not an implicit live
collector or permission to invoke the candidate service. Fixture execution is
simulation. None of these rows is evidence that a real provider call succeeded.

| Role | Intended output | Existing service seam | Current wiring and remaining functional gap |
|---|---|---|---|
| A01 Operations Commander | Mission plan, typed tasks | `claude-runner`, `workflow-worker` | Durable bounded task orchestration and persisted reasoning/artifacts; real plan quality and complete business-result synthesis still need live evidence |
| A02 Knowledge Steward | Fact status, instruction revision | `knowledge` | Reasoning/artifacts over supplied sources; governed role-to-service source ingestion and fact updates not wired |
| A03 Trends and Keywords | Opportunity brief | `knowledge`, provider adapters | Reasoning/artifacts only; real demand/keyword collection and source-backed brief acceptance remain |
| A04 FAQ Intelligence | Question/page map, unanswered intent | `knowledge`, `inbox` | Reasoning/artifacts only; role-driven conversation retrieval, clustering, and page mapping not wired |
| A05 Competitive Visibility | Visibility delta | `knowledge`, `seo` | Reasoning/artifacts only; live rank/competitor collection and comparable observations not wired |
| A06 Technical SEO | Technical fix proposal | `seo`, `probes` | Reasoning/artifacts only; real audit/crawl retrieval and permitted repair handoff not wired |
| A07 On-Page SEO | On-page proposal | `seo`, `owner-staging` | Reasoning/artifacts only; exact page-field read/write bridge not wired |
| A08 AEO | Answer bundle proposal | `knowledge`, `content` | Reasoning/artifacts only; approved-fact retrieval tools and role-specific answer checks remain |
| A09 GEO | Readiness report | `knowledge`, `seo` | Reasoning/artifacts only; real discovery observations not wired; no inferred ChatGPT presence |
| A10 Schema and Entity | Schema proposal | `seo`, `knowledge` | Reasoning/artifacts only; entity retrieval, schema validation, and governed apply not wired |
| A11 Semantic Search | Search explanation, no-result analysis | `seo` | Reasoning/artifacts only; scoped query/catalog/filter tool access not wired |
| A12 Editorial Strategist | Editorial plan, content brief | `content`, `knowledge` | Typed child reasoning and persisted output available; actual opportunity evidence must be supplied, not invented by A01 |
| A13 Content Writer | Article draft | `content`, consortium workflow bridge | Scoped local reads and bound-A25-reviewed local DRAFT materialization wired; live-model proof and external release remain |
| A14 Social/Creative | Channel variant | `content` | Reasoning/artifacts only; approved campaign/media retrieval and validated variant materialization not wired |
| A15 CMS Publisher | Publish intent, verification request | `content`, `owner-staging`, gateway | Reasoning/artifacts only; authorized real CMS adapter action and independent read-back not wired |
| A16 Distribution | Distribution intent, receipts | `content`, provider adapters | Reasoning/artifacts only; actual destination routing, grants, and receipt reconciliation not wired |
| A17 Local Presence | Local update proposal | `content`, provider adapters | Reasoning/artifacts only; GBP profile read and bounded provider update not wired |
| A18 Reputation | Response proposal, escalation | `inbox`, provider adapters | Reasoning/artifacts only; review ingestion and actual response/escalation service bridge not wired |
| A19 Reliability | Diagnosis, typed tasks | `probes`, `recovery` | Reasoning/artifacts only; real probe-event subscriptions and diagnostic tools not wired |
| A20 Browser QA | Journey report, defect ticket | `probes` | Reasoning/artifacts only; role-bound browser transport/journey execution not wired; developer browser tests are not this role capability |
| A21 Forms/Leads QA | Canary receipt, defect ticket | `lead-capture` | Reasoning/artifacts only; role-triggered synthetic submission, independent verification, and cleanup not wired |
| A22 CRM QA | QA report, mapping defect | `lead-capture`, mapping store | Reasoning/artifacts only; real CRM reads and field-map validation bridge not wired |
| A23 Integration Reliability | Incident, typed tasks | `recovery`, provider adapters | Reasoning/artifacts only; real health/delivery event subscriptions and bounded repair tools not wired |
| A24 Repair/Release | Fix proposal, release request | `repair` | Reasoning/artifacts only; defect reproduction, bounded patch/test execution, and release bridge not wired |
| A25 Independent Reviewer | Review verdict | `claude-runner`, durable auxiliary jobs, workflow bridge | Exact immutable proposal/evidence binding and explicit verdict checks wired for local materializers; live-provider review quality unverified |
| A26 Inbox Triage | Triage label, ownership | `inbox` | Scoped local conversation reads and reviewed triage handoff wired; provider import and ownership-transfer tools not wired |
| A27 After-Hours Concierge | Reply proposal, escalation | `inbox`, `knowledge` | Scoped local reads and reviewed unqueued reply draft wired; actual provider sends/delivery and full policy-tool integration not wired |
| A28 Qualification/Booking | Lead update, booking handoff | `inbox`, provider adapters | Scoped local reads and reviewed lead handoff wired; CRM identity/write and booking-provider evidence/actions not wired |
| A29 Human Handoff | Handoff record, follow-up task | `inbox`, `recovery` | Reasoning/artifacts only as a role; its own escalation/acknowledgement/ownership-transfer tool bridge not wired |
| A30 Analytics | Analytics report, experiment proposal | `paid-media`, `seo`, `learning-worker` | Reasoning/artifacts only; actual measurement-window retrieval, denominators, and outcome attribution not wired |

## Verification scope

Automated file-store/service tests exercise actual local records, immutable
artifacts, stale/rejected/self-review gates, manual intake, authentication,
CSRF, idempotency, and restart behavior. Engine tests cover persisted lineage,
interrupted child/reviewer recovery, completed-task preservation, budget
reservation recovery, graph bounds, cancellation, and guarded owner
acknowledgement.

Controlled model/HTTP responses and controlled API review adapters exercise
transport validation and the successful reviewed-draft materialization path.
They are not proof that Anthropic accepted a real credential or returned a
usable live answer. Integration browser checks exercised actual manual lead
entry followed by a fixture A27 mission and its visible state; fixture review
remains labeled as such. Those checks do not establish a live A25 approval,
an outbound delivery, or the A20 browser agent's own tool wiring.

Relevant automated suites:

- `apps/api/src/consortium-workflows.test.ts`
- `apps/api/src/inbox-http.test.ts`
- `apps/api/src/consortium-http.test.ts`
- `services/workflow-worker/src/consortium-missions.test.ts`
- `services/claude-runner/src/anthropic-http.test.ts`

No videos or other media are required for this work. No real model calls,
provider writes, customer sends, or production deployment were observed in the
verification described here. Live API verification remains unperformed.

## Ordered implementation gates

1. **Local typed delegation — completed locally.** Bounded role dispatch,
   typed parent/child scope, persistent output resolution, and denial gates are
   implemented and exercised. A contract or fixture run still does not prove
   business-tool capability or model answer quality.
2. **Durable local reasoning workflow — completed locally with FILE_JOURNAL.**
   Persisted graph/attempts/results/hooks, explicit interrupted-work resume,
   immutable artifacts, cancellation checks, and completed-task preservation
   are implemented and tested. This milestone does not mean a Temporal cluster,
   distributed worker polling, or exactly-once provider invocation is working.
3. **Live model proof and remaining scoped tools — pending.** HTTP configuration,
   admission guards, unknown-cost reservations, and four local materializers
   are implemented. Supply the credential securely, select/verify the model
   and pricing, run an explicitly approved small live mission, reconcile
   actual usage, and add role-specific service bridges and acceptance tests.
   Do not substitute relabeled fixtures for unavailable evidence.
4. **Integrated staging release mission — pending.** Prove real evidence →
   relevant SEO specialists → A12/A13 → exact A25 review → separate owner/grant
   authorization → A15 bounded staging apply → A20 independent verification →
   A30 grounded owner report. Current local drafts and owner acknowledgement
   do not establish this release chain.
5. **Remaining workstreams and external integrations — pending.** Wire actual
   inbox provider import/send, CRM, booking, CMS publishing, visibility,
   distribution/reputation, and reliability/repair events and tools. Exercise
   each role where needed; do not invoke all thirty for every mission.
6. **Operational pilot and deployment — pending.** Extend the local failure
   tests to real configured providers, reconciliation, safe credential/storage
   operations, deployment, and observed availability. Validate duplicate
   events, stale evidence, provider failures, budget exhaustion, cancellation,
   worker crashes, and human takeover in that environment before making a
   production-readiness claim.
