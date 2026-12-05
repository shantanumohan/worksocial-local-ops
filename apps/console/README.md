# `@worksocial/console`

Minimal console:

- `/login` — real local session login (not cosmetic)
- `/authority` — operating mode, stop switch, honest connected/authorized/verified labels
- `/mapping` — production bindings, adapter status (NOT_WIRED/FIXTURE), write-path evidence
- `/roles` — A01–A30 status, last-run evidence, fixture evaluate-all
- `/consortium` — desktop agent missions: objective/evidence, content or lead workflow, A01–A30 root role, fixture/live availability, restart-safe trace, blockers, explicit retry/resume/cancel
- `/missions` — existing pilot staging missions (separate from consortium execution)
- `/monitoring` — HTTP/DOM probes and form-to-CRM canaries
- `/knowledge` — fact registry + demand/trend/FAQ/rank signals with honest support labels
- `/seo` — page audits, SEO proposals, schema validation, fixture semantic search, gateway pilot release
- `/content` — article pipeline, destination variants, gateway CMS/GBP/social receipts
- `/inbox` — after-hours conversations, concierge draft/queue/send, takeover, fixture lead, handoff
- `/repair` — bounded repair tickets/proposals, inject defect, independent review, fixture release/verify
- `/learning` — multi-model registry, last training metrics, proposals awaiting review

Full React route map (v5 25 screens) is out of scope for this slice. No live providers. Live CMS/GBP/social/inbox/repair remain NOT_WIRED. Learning is proposals-only (no authority expansion). Model claims / HYPOTHESIS are never published truth.

## Agent missions

The Agent missions navigation link opens `/consortium`. Requests use the existing
session cookie and CSRF token, including when the configured API origin is `/bff`.
Fixture mode is the default. Live mode is selectable only when the API reports
`runtime.liveAvailable`; availability is not evidence of successful live execution.
When supplied, `runtime.budget` is shown in minor units with committed/available
amounts and unknown-outcome attempts; no currency or unreported balance is assumed.

The content/lead workflow selection labels the objective sent to the consortium;
it does not enable publishing, outreach, or an authorization bypass. Resume is
offered only for failed/interrupted work, never immutable blockers or missing/rejected
independent review. Failed/interrupted retries require an
explicit warning about unknown provider outcomes/cost. Cancellation stops future
work, but cannot undo an in-flight provider call.

The separate **Accept reviewed drafts and continue** action appears only when the
server reports `ownerReviewReady: true` and a valid nonempty `ownerReviewJobIds` set: independent review has passed, local drafts
are saved, and server-side readiness checks are satisfied. Owner confirmation warns
that remaining bounded reasoning may make further live calls within the persistent
budget reservation cap. The admin/CSRF-protected acknowledgement endpoint records
the acceptance; it grants no publication, sending, release, or customer-contact
authorization. Missing/rejected review and other immutable blocked states instead
offer cancellation and guidance to create a corrected new mission.
Acknowledgement submits an exact copy of the displayed reviewed job IDs captured
at click time, never an empty request or a subsequently changed set. If the server
returns `OWNER_REVIEW_CHANGED`, the screen refreshes the current evidence and asks
the owner to read the current drafts; it never automatically accepts new job IDs.

Lead workflows can optionally target an existing inbound conversation by its ID
(available in Inbox). This is sent as `assetId` only when supplied. Steps requiring
a conversation pause without one; the screen never fabricates inbound messages.
The conversation picker loads existing names, channels, and explicit fixture/manual
source labels; advanced ID entry remains available. No target is selected by default.
Choosing Lead workflow also exposes an explicit manual-entry form for an actual
incoming message supplied by the owner, with a required manual-source acknowledgement.
It uses the admin/CSRF-protected `/inbox/manual-entry` endpoint and then selects the
persisted conversation as the mission target. This only records local input: it
does not sync a provider, send a message, or update a CRM. Manual-entry and mission
requests keep independent retry keys; uncertain manual entry blocks mission launch
until resolved or explicitly discarded with a duplicate-risk warning.

Recorded deliverables can be read inline through the mission-scoped artifact
endpoint, pinned to their recorded revision. The reader renders the full returned
content as plain text, including trust/review labels and checksum, never executable
HTML. Open draft content remains visible across mission polls; superseded reads
cannot overwrite a newer selection. Record references come only from the mission
DTO, not generated text, with broad links to Content and Inbox. Reading a draft is
not approval, publication, or permission to send. Attempt histories show status,
reported cost/reservation in minor units, and explicitly unreported cost.

An uncertain create response retains the original payload and idempotency key
until a retry succeeds or the owner explicitly discards it after a duplicate-risk
warning. Reads never submit missions. Polling runs only for queued/running
missions in a visible tab, stops after read errors, and can be restarted manually.
Review-paused missions require a manual refresh or a return to the tab to pick up
external changes.

Focused checks (from the repository root):

```sh
pnpm exec tsc -b apps/console --pretty false
pnpm --filter @worksocial/console test
```

The tests execute the rendered client script against a minimal DOM and exercise
the HTTP page routes. They are not browser acceptance or proof of live provider
execution.
