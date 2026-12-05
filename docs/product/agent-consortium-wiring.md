# Thirty-agent consortium: capability audit and first dispatch slice

This audit covers main at `74a7b0a` and the local delegation implementation in
this change. A registered contract is not a verified agent capability. All
thirty roles have contracts and deterministic fixture execution; no live model
or provider functionality is claimed by this audit.

## What this slice connects

Local `/roles/run` missions now dispatch validated child requests through the
existing bounded runner. The fixture A01 requests A12; A12 executes and stops at
`awaiting_review`. Both completed runs appear in `/roles/state` history.
The response includes parent job IDs, actual depth, objectives, execution mode,
blocked requests, and aggregate dispatch status.

Dispatch inherits the site, asset, grant, source revision, policy, trigger and
workflow. Child inputs must be present in the parent's supplied input artifact
IDs. Model-claimed output IDs do not expand that scope. New output artifacts
need a persisted, authorization-checked resolver before downstream handoff;
this slice does not establish artifact existence or factual correctness.
Role/depth/fanout gates, ancestor-cycle rejection and a 30-run mission cap bound
execution. Child IDs and idempotency keys are stable for an identical parent
request. Fixture parents force fixture children; live parents require live
children. Agent-emitted effects are not applied by this dispatcher.

This is **in-process delegation**, not a durable scheduler. Completed run
history is file-backed by the API, but it is recorded after local dispatch
returns. In-flight tasks, dispatch lineage and pending child work do not survive
an API crash. Repeating a request after restart can re-execute reasoning.
Temporal missions still use their existing effect-boundary workflow; that
workflow does not call this dispatcher or the role runner.

`completed` means the local role-dispatch pass completed, not that a provider
effect or business outcome was independently verified. `awaiting_review` pauses
descendant dispatch; it does not create or synthesize an A25 approval. Rejected
delegations produce `blocked`; runner failures produce `failed`.

## Capability audit

The output column comes from the role registry. Service seams are implementation
candidates, not assertions of role-to-service wiring. Every row still needs a
real evidence package, a scoped tool bridge, and a role-specific functional
acceptance test beyond generic fixture evaluation.

| Role | Intended output | Existing service seam | Missing functional wiring |
|---|---|---|---|
| A01 Operations Commander | Mission plan, typed tasks | `claude-runner`, `workflow-worker` | Real goal-to-plan output; persistent dependency graph and result synthesis |
| A02 Knowledge Steward | Fact status, instruction revision | `knowledge` | Scoped source ingestion and governed fact retrieval |
| A03 Trends and Keywords | Opportunity brief | `knowledge`, provider adapters | Real demand/keyword observations and source-backed brief |
| A04 FAQ Intelligence | Question/page map, unanswered intent | `knowledge`, `inbox` | Conversation-to-question clustering and page evidence |
| A05 Competitive Visibility | Visibility delta | `knowledge`, `seo` | Actual rank/competitor collection and comparable observations |
| A06 Technical SEO | Technical fix proposal | `seo`, `probes` | Audit/crawl inputs to role output and repair handoff |
| A07 On-Page SEO | On-page proposal | `seo`, `owner-staging` | Actual page/intent evidence to exact proposed fields |
| A08 AEO | Answer bundle proposal | `knowledge`, `content` | Approved-fact retrieval and answer quality checks |
| A09 GEO | Readiness report | `knowledge`, `seo` | Real discovery observations; no inferred ChatGPT presence |
| A10 Schema and Entity | Schema proposal | `seo`, `knowledge` | Entity facts to validated schema with source citations |
| A11 Semantic Search | Search explanation, no-result analysis | `seo` | Scoped query/catalog/filter access and grounded explanations |
| A12 Editorial Strategist | Editorial plan, content brief | `content`, `knowledge` | A01 child execution now works in fixture; actual opportunity-to-brief work remains |
| A13 Content Writer | Article draft | `content`, evidence cycle | Real brief/fact package to persisted article, then exact A25 binding |
| A14 Social/Creative | Channel variant | `content` | Approved campaign/media inputs to validated variants |
| A15 CMS Publisher | Publish intent, verification request | `content`, `owner-staging`, gateway | Reviewed proposal to authorized adapter action and independent read-back |
| A16 Distribution | Distribution intent, receipts | `content`, provider adapters | Per-destination routing, scoped grants and actual receipt reconciliation |
| A17 Local Presence | Local update proposal | `content`, provider adapters | GBP profile read and bounded update proposal |
| A18 Reputation | Response proposal, escalation | `inbox`, provider adapters | Review ingestion and policy-grounded replies/escalations |
| A19 Reliability | Diagnosis, typed tasks | `probes`, `recovery` | Real probe event subscriptions and evidence-led diagnosis |
| A20 Browser QA | Journey report, defect ticket | `probes` | Bound real browser/session transport and runnable journey specifications |
| A21 Forms/Leads QA | Canary receipt, defect ticket | `lead-capture` | Role-triggered controlled synthetic submission, verification and cleanup |
| A22 CRM QA | QA report, mapping defect | `lead-capture`, mapping store | Real CRM read evidence and field-map validation |
| A23 Integration Reliability | Incident, typed tasks | `recovery`, provider adapters | Health/delivery events to actual diagnostic and repair tasks |
| A24 Repair/Release | Fix proposal, release request | `repair` | Real defect/reproduction inputs, bounded patch, tests and A25 handoff |
| A25 Independent Reviewer | Review verdict | `runEvidenceCycle`, evidence missions | Exact artifact/evidence binding from consortium tasks; separate review execution |
| A26 Inbox Triage | Triage label, ownership | `inbox` | Real inbound event to agent task and durable ownership update |
| A27 After-Hours Concierge | Reply proposal, escalation | `inbox`, `knowledge` | Conversation/fact/policy package to reviewed or grant-authorized response |
| A28 Qualification/Booking | Lead update, booking handoff | `inbox`, provider adapters | Actual qualification schema, CRM identity and booking evidence |
| A29 Human Handoff | Handoff record, follow-up task | `inbox`, `recovery` | Durable escalation routing, acknowledgement and ownership transfer |
| A30 Analytics | Analytics report, experiment proposal | `paid-media`, `seo`, `learning-worker` | Actual measurement windows/denominators and outcome attribution |

## Ordered implementation gates

1. **Local typed delegation (this change).** Demonstrate A01 → A12, record both
   runs, pause for review, and deny spoofed issuers, unscoped evidence, cycles,
   excessive fanout and excessive depth.
2. **Durable reasoning workflow.** Persist the mission graph, task claims,
   inputs, outputs and child scheduling atomically; call the role runner from
   Temporal activities. Prove actual worker polling and restart recovery.
   Reconcile interrupted model calls and unknown usage rather than promising
   exactly-once model invocation.
3. **Scoped capabilities and live model execution.** Bridge existing service
   operations into role-specific tools. Resolve a real evidence package before
   a job runs. Require explicit live execution, approved model budget and
   measured usage; no fixture fallback for a required live run.
4. **One integrated staging mission.** A01/A02 → relevant SEO specialists →
   A12/A13 → exact A25 review → owner/grant authorization → A15 staging apply →
   A20 independent verification → A30 owner report. Exercise rejection and
   revision without publishing to a live provider.
5. **Remaining workstreams.** Wire visibility, distribution/reputation,
   reliability/repair, and customer-response roles to their actual events and
   service operations. Test each role where it belongs; do not invoke all
   thirty for every mission.
6. **Operational pilot.** Test duplicate events, stale evidence, provider
   failures, budget exhaustion, cancellation, worker crashes and human takeover.
   Report observed outcomes rather than fixture acceptance as production proof.

No live model spending, provider writes, schedules, customer messages or
production deployment are enabled by this change.
