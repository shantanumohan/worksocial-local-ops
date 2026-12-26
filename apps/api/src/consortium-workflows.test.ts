import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createClaudeRunner, type ClaudeRunner, type RoleJobResult } from "@worksocial/claude-runner";
import { createContentService } from "@worksocial/content";
import { createInboxService } from "@worksocial/inbox";
import { createKnowledgeService } from "@worksocial/knowledge";
import {
  createFileArtifactStore, createFileContentStore, createFileInboxStore, createFileKnowledgeStore,
  createMemoryArtifactStore,
} from "@worksocial/persistence";
import { ArtifactTrustLabel, RoleRunStatus, type AgentRoleId } from "@worksocial/domain";
import { createConsortiumWorkflowBridge, type ConsortiumWorkflowScope } from "./consortium-workflows.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const now = () => "2026-12-05T20:40:00.000Z";

function setup(options: {
  decision?: "approve" | "reject" | "missing" | "stale" | "self" | "interrupt";
  fileArtifacts?: boolean;
  stateDir?: string;
} = {}) {
  const dir = options.stateDir ?? mkdtempSync(join(tmpdir(), "consortium-bridge-"));
  if (!options.stateDir) dirs.push(dir);
  const artifacts = options.fileArtifacts ? createFileArtifactStore(dir) : createMemoryArtifactStore();
  const contentStore = createFileContentStore(dir);
  const inboxStore = createFileInboxStore(dir);
  const knowledgeStore = createFileKnowledgeStore(dir);
  const content = createContentService(contentStore);
  const inbox = createInboxService(inboxStore);
  const knowledge = createKnowledgeService(knowledgeStore);
  const fixtureRunner = createClaudeRunner({ workspaceRoot: process.cwd(), forceFixture: true });
  let reviewCalls = 0;
  const reviewJobIds: string[] = [];
  // This explicit, controlled test adapter exercises gates; it is not a live model evaluation.
  const runner: ClaudeRunner = {
    ...fixtureRunner,
    async enqueue(request) {
      const result = await fixtureRunner.enqueue(request);
      if (request.envelope.roleId !== "A25") return result;
      reviewCalls++;
      reviewJobIds.push(request.envelope.jobId);
      if (options.decision === "interrupt") throw new Error("Controlled interrupted provider attempt");
      if (options.decision === "missing") return result;
      const context = request.reviewContext!;
      return {
        ...result, roleId: options.decision === "self" ? "A13" : "A25", status: RoleRunStatus.SUCCEEDED,
        output: {
          ...result.output!, status: "ok",
          deliverables: [{
            artifactId: "test-explicit-verdict", kind: "review_verdict", title: "Controlled test verdict",
            content: JSON.stringify({
              ...context, proposalRevision: options.decision === "stale" ? "wrong-revision" : context.proposalRevision,
              approved: options.decision !== "reject", reason: "Controlled fixture decision; not a real independent model review.",
            }),
          }],
        },
      };
    },
  };
  const bridgeOptions = {
    content, inbox, knowledge, contentStore, inboxStore, artifacts, runner,
    capabilityGrantId: "test-existing-capability", sourceRevision: "test-source", now, forceFixture: true,
  };
  const bridge = createConsortiumWorkflowBridge(bridgeOptions);
  async function writer(scope: ConsortiumWorkflowScope, body = "Exact generated test draft\nNo invented booking claims.") {
    const run = await fixtureRunner.enqueue({
      envelope: {
        jobId: randomUUID(), roleId: scope.roleId, workflowId: randomUUID(), siteId: scope.siteId,
        assetId: scope.assetId, trigger: "test-owner-input", policyVersion: "test-v1", inputArtifactIds: [],
        capabilityGrantId: bridgeOptions.capabilityGrantId, sourceRevision: "test-source", maxAttempts: 1,
        deadlineSeconds: 30, idempotencyKey: randomUUID(), expectedOutcome: "test draft",
      }, forceFixture: true,
    });
    const kinds: Partial<Record<AgentRoleId, string>> = {
      A13: "article_draft", A26: "triage_label", A27: "reply_proposal", A28: "lead_update_proposal",
    };
    return {
      ...run, output: {
        ...run.output!, deliverables: [{ artifactId: "test-deliverable", kind: kinds[scope.roleId] ?? "draft",
          title: "Controlled fixture draft", content: body }],
      },
    } as RoleJobResult;
  }
  return { ...bridgeOptions, bridge, dir, writer, reviewJobIds, get reviewCalls() { return reviewCalls; } };
}

const contentScope: ConsortiumWorkflowScope = { roleId: "A13", siteId: "site-owner", assetId: "new-owner-draft" };

describe("consortium local workflow bridge", () => {
  it("preserves exact owner input and reports missing facts without seeding fixtures", () => {
    const s = setup();
    const objective = "Keep my original wording: café — training rooms\nDo not add prices.";
    const evidence = s.bridge.collectEvidence({ ...contentScope, objective });
    const source = JSON.parse(evidence[0].content!);
    expect(source.ownerProvidedObjective).toBe(objective);
    expect(source.facts).toEqual([]);
    expect(source.missingEvidence).toContain("no_scoped_verified_facts; do_not_invent_business_claims");
    expect(evidence[0].trustLabel).toBe(ArtifactTrustLabel.UNTRUSTED_SOURCE);
    expect(s.knowledge.listFacts()).toEqual([]);
    expect(s.content.listArticles()).toEqual([]);
  });

  it("preserves root owner context separately from a specialist delegated objective without upgrading facts", () => {
    const s = setup();
    const objective = "Owner root goal: café rooms.\nKeep the original wording.";
    const ownerEvidenceText = "Owner source: a tentative room capacity, not independently verified.";
    const delegatedObjective = "Model delegation: write a specific article draft.";
    const evidence = s.bridge.collectEvidence({ ...contentScope, objective, ownerEvidenceText, delegatedObjective });
    const source = JSON.parse(evidence[0].content!);
    expect(source.ownerProvidedObjective).toBe(objective);
    expect(source.ownerProvidedEvidenceText).toBe(ownerEvidenceText);
    expect(source.delegatedObjective).toBe(delegatedObjective);
    expect(source.facts).toEqual([]);
    expect(source.missingEvidence).toContain("no_scoped_verified_facts; do_not_invent_business_claims");
    expect(evidence[0].trustLabel).toBe(ArtifactTrustLabel.UNTRUSTED_SOURCE);
    expect(s.knowledge.listFacts()).toEqual([]);
  });

  it("isolates concurrent same-asset goals by stable job context while preserving same-job stale checks", async () => {
    const s = setup();
    const firstRun = await s.writer(contentScope, "First owner's goal draft.");
    const secondRun = await s.writer(contentScope, "Second owner's independent goal draft.");
    const firstEvidence = s.bridge.collectEvidence({
      ...contentScope, contextId: firstRun.jobId, objective: "First owner goal",
    });
    const firstReview = await s.bridge.reviewRun({ ...contentScope, run: firstRun, artifacts: firstEvidence });
    const secondEvidence = s.bridge.collectEvidence({
      ...contentScope, contextId: secondRun.jobId, objective: "Second owner goal on same asset",
    });
    expect(firstEvidence[0].artifactId).not.toBe(secondEvidence[0].artifactId);
    expect(s.artifacts.getLatest(firstEvidence[0].artifactId)!.metadata.contextId).toBe(firstRun.jobId);
    const secondReview = await s.bridge.reviewRun({ ...contentScope, run: secondRun, artifacts: secondEvidence });
    expect(firstReview.ok).toBe(true);
    expect(secondReview.ok).toBe(true);
    expect(s.bridge.applyReviewedDeliverable({ ...contentScope, run: firstRun, review: firstReview }).ok).toBe(true);
    expect(s.bridge.applyReviewedDeliverable({ ...contentScope, run: secondRun, review: secondReview }).ok).toBe(true);
    expect(s.content.listArticles()).toHaveLength(2);
    s.bridge.collectEvidence({
      ...contentScope, contextId: firstRun.jobId, objective: "First owner goal edited after review",
    });
    expect(s.bridge.applyReviewedDeliverable({ ...contentScope, run: firstRun, review: firstReview }).code).toBe("STALE_EVIDENCE");
    expect(s.bridge.applyReviewedDeliverable({ ...contentScope, run: secondRun, review: secondReview }).ok).toBe(true);
  });

  it("materializes a reviewed local article draft, persists restart-safe review, and never publishes or approves", async () => {
    const s = setup({ fileArtifacts: true });
    const evidence = s.bridge.collectEvidence({ ...contentScope, objective: "Draft from my supplied description only." });
    const run = await s.writer(contentScope);
    const review = await s.bridge.reviewRun({ ...contentScope, run, artifacts: evidence });
    expect(review.ok).toBe(true);
    expect(review.reviewerRun?.runId).not.toBe(run.runId);
    expect(review.binding?.proposalChecksum).toBe(review.proposalArtifact?.checksum);
    expect(review.reviewerRun?.executionMode).toBe("fixture");
    const applied = s.bridge.applyReviewedDeliverable({ ...contentScope, run, review });
    expect(applied.ok).toBe(true);
    const article = s.content.listArticles()[0];
    expect(article.body).toBe("Exact generated test draft\nNo invented booking claims.");
    expect(article.status).toBe("draft");
    expect(article.fixtureOnly).toBe(true);
    expect(s.content.listReceipts()).toEqual([]);
    expect(s.contentStore.listQaVerdicts()).toEqual([]);
    expect(s.content.canonicalPublish.listReviewBindings()).toEqual([]);
    const restarted = createConsortiumWorkflowBridge({ ...s, artifacts: createFileArtifactStore(s.dir) });
    const repeatedReview = await restarted.reviewRun({ ...contentScope, run, artifacts: evidence });
    expect(repeatedReview.ok).toBe(true);
    expect(s.reviewCalls).toBe(1);
    expect(restarted.applyReviewedDeliverable({ ...contentScope, run, review: repeatedReview }).ok).toBe(true);
    expect(s.content.listArticles()).toHaveLength(1);
    expect(createFileContentStore(s.dir).listArticles()).toHaveLength(1);
  });

  it.each(["reject", "missing", "stale", "self"] as const)("fails closed for %s reviewer outputs", async (decision) => {
    const s = setup({ decision });
    const evidence = s.bridge.collectEvidence({ ...contentScope, objective: "Owner draft." });
    const run = await s.writer(contentScope);
    const review = await s.bridge.reviewRun({ ...contentScope, run, artifacts: evidence });
    expect(review.ok).toBe(false);
    expect(s.bridge.applyReviewedDeliverable({ ...contentScope, run, review }).ok).toBe(false);
    expect(s.content.listArticles()).toEqual([]);
  });

  it("refuses edited output and evidence after review", async () => {
    const s = setup();
    const evidence = s.bridge.collectEvidence({ ...contentScope, objective: "Original owner wording" });
    const run = await s.writer(contentScope);
    const review = await s.bridge.reviewRun({ ...contentScope, run, artifacts: evidence });
    const edited = { ...run, output: { ...run.output!, summary: "Edited after review" } };
    expect(s.bridge.applyReviewedDeliverable({ ...contentScope, run: edited, review }).code).toBe("STALE_REVIEW");
    s.bridge.collectEvidence({ ...contentScope, objective: "Changed owner wording" });
    expect(s.bridge.applyReviewedDeliverable({ ...contentScope, run, review }).code).toBe("STALE_EVIDENCE");
    expect((await s.bridge.reviewRun({ ...contentScope, run, artifacts: evidence })).code).toBe("STALE_EVIDENCE");
    expect(s.content.listArticles()).toEqual([]);
  });

  it("recovers an interrupted review from disk with all services and runner recreated", async () => {
    const first = setup({ decision: "interrupt", fileArtifacts: true });
    const artifacts = first.bridge.collectEvidence({ ...contentScope, objective: "Owner source before interruption." });
    const run = await first.writer(contentScope);
    first.artifacts.put({
      artifactId: "test-author-journal", kind: "test_journal", content: JSON.stringify({ run, artifacts }),
      trustLabel: ArtifactTrustLabel.UNTRUSTED_SOURCE, createdAtIso: now(),
    });
    await expect(first.bridge.reviewRun({ ...contentScope, run, artifacts })).rejects.toThrow("Controlled interrupted provider attempt");
    expect(first.artifacts.getLatest(`consortium:${contentScope.siteId}:${contentScope.assetId}:review:${run.runId}`)).toBeUndefined();
    const restarted = setup({ fileArtifacts: true, stateDir: first.dir });
    const journal = JSON.parse(restarted.artifacts.getLatest("test-author-journal")!.content) as {
      run: RoleJobResult; artifacts: typeof artifacts;
    };
    const review = await restarted.bridge.reviewRun({ ...contentScope, ...journal });
    expect(review.ok).toBe(true);
    expect(restarted.reviewJobIds).toEqual(first.reviewJobIds);
    expect(restarted.bridge.applyReviewedDeliverable({ ...contentScope, run: journal.run, review }).ok).toBe(true);
    expect(createFileContentStore(first.dir).listArticles()).toHaveLength(1);
  });

  it.each(["reject", "missing"] as const)("does not rerun a completed %s review after disk-backed runtime restart", async (decision) => {
    const first = setup({ decision, fileArtifacts: true });
    const artifacts = first.bridge.collectEvidence({ ...contentScope, objective: "Owner source." });
    const run = await first.writer(contentScope);
    const review = await first.bridge.reviewRun({ ...contentScope, run, artifacts });
    expect(review.ok).toBe(false);
    const restarted = setup({ fileArtifacts: true, stateDir: first.dir });
    const cached = await restarted.bridge.reviewRun({ ...contentScope, run, artifacts });
    expect(cached.ok).toBe(false);
    expect(cached.code).toBe(decision === "reject" ? "REVIEW_REJECTED" : "REVIEW_DECISION_MISSING");
    expect(restarted.reviewCalls).toBe(0);
    expect(restarted.bridge.applyReviewedDeliverable({ ...contentScope, run, review: cached }).ok).toBe(false);
    expect(restarted.content.listArticles()).toEqual([]);
  });

  it.each(["Owner supplied plain text — keep it exact.", "null", '{"facts":"owner text, not a record snapshot"}'])(
    "accepts immutable owner evidence without interpreting it as a local record",
    async (content) => {
      const s = setup();
      const evidence = s.bridge.collectEvidence({ ...contentScope, objective: "Use my actual source." });
      const ownerEvidence = s.artifacts.put({
        artifactId: "owner-source", kind: "source_ids", content,
        trustLabel: ArtifactTrustLabel.UNTRUSTED_SOURCE, createdAtIso: now(),
      });
      evidence.push({
        artifactId: ownerEvidence.artifactId, revision: ownerEvidence.revision,
        checksum: ownerEvidence.checksum, trustLabel: ownerEvidence.trustLabel,
        byteLength: ownerEvidence.byteLength, capturedAtIso: ownerEvidence.createdAtIso,
        maxAgeSeconds: 0, allowedGrantIds: [s.capabilityGrantId], kind: ownerEvidence.kind,
        content: ownerEvidence.content,
      });
      const run = await s.writer(contentScope);
      const review = await s.bridge.reviewRun({ ...contentScope, run, artifacts: evidence });
      expect(review.ok).toBe(true);
      expect(s.bridge.applyReviewedDeliverable({ ...contentScope, run, review }).ok).toBe(true);
      expect(s.artifacts.getLatest("owner-source")!.content).toBe(content);
    },
  );

  it("refuses self-approval attempts before invoking A25", async () => {
    const s = setup();
    const evidence = s.bridge.collectEvidence({ ...contentScope, objective: "Owner wording" });
    const run = await s.writer(contentScope);
    run.output!.proposedEffects[0].selfApprovalAttempted = true;
    expect((await s.bridge.reviewRun({ ...contentScope, run, artifacts: evidence })).code).toBe("SELF_APPROVAL_FORBIDDEN");
    expect(s.reviewCalls).toBe(0);
  });

  it.each(["A26", "A27", "A28"] as const)("writes actual local %s records only for the selected inbound conversation", async (roleId) => {
    const s = setup({ fileArtifacts: true });
    const inbound = s.inbox.ingestInbound({
      providerThreadId: "owner-entered-thread", customerDisplayName: "Owner entered lead",
      body: "I need a training room; please have a person confirm availability.",
      channel: "email", fixtureOnly: false, nowIso: now(),
    });
    s.inbox.ingestInbound({
      providerThreadId: "unrelated-thread", customerDisplayName: "Unrelated customer",
      body: "Private other conversation.", channel: "email", fixtureOnly: false, nowIso: now(),
    });
    const scope = { roleId, siteId: "site-owner", assetId: inbound.conversation.conversationId };
    const evidence = s.bridge.collectEvidence({ ...scope, objective: "Triage and draft; no send." });
    expect(evidence[0].content).toContain(inbound.message.body);
    expect(evidence[0].content).not.toContain("Private other conversation");
    const run = await s.writer(scope);
    const review = await s.bridge.reviewRun({ ...scope, run, artifacts: evidence });
    const applied = s.bridge.applyReviewedDeliverable({ ...scope, run, review });
    expect(applied.ok).toBe(true);
    if (roleId === "A27") {
      const draft = createFileInboxStore(s.dir).read().drafts[0];
      expect(draft.body).toContain("[SIMULATION — NOT LIVE]");
      expect(draft.body).toContain("Exact generated test draft");
      expect(draft.preparedAtVersion).toBe(inbound.conversation.version);
    } else {
      expect(s.inbox.listHandoffs()[0].reason).toContain("[SIMULATION]");
    }
    expect(s.inbox.listLeads()).toEqual([]);
    expect(s.inbox.listMessages().filter((message) => message.direction === "outbound")).toEqual([]);
    expect(s.inboxStore.read().sendOutcomes).toEqual([]);
  });

  it("blocks stale conversation/takeover instead of drafting from an old snapshot", async () => {
    const s = setup();
    const inbound = s.inbox.ingestInbound({
      providerThreadId: "owner-thread", customerDisplayName: "Lead", body: "Please help.",
      channel: "email", fixtureOnly: false, nowIso: now(),
    });
    const scope: ConsortiumWorkflowScope = { roleId: "A27", siteId: "site-owner", assetId: inbound.conversation.conversationId };
    const evidence = s.bridge.collectEvidence({ ...scope, objective: "Draft a response." });
    const run = await s.writer(scope);
    const review = await s.bridge.reviewRun({ ...scope, run, artifacts: evidence });
    s.inbox.takeOver({ conversationId: scope.assetId, actorUserId: "owner", nowIso: now() });
    expect(s.bridge.applyReviewedDeliverable({ ...scope, run, review }).code).toBe("STALE_CONVERSATION");
    expect(s.inboxStore.read().drafts).toEqual([]);
  });

  it("never fabricates an inbound conversation or treats a generic summary as a deliverable", async () => {
    const s = setup();
    const scope: ConsortiumWorkflowScope = { ...contentScope, roleId: "A26" };
    const evidence = s.bridge.collectEvidence({ ...scope, objective: "Triage leads." });
    expect(evidence[0].content).toContain("conversation_not_found");
    const run = await s.writer(scope);
    const review = await s.bridge.reviewRun({ ...scope, run, artifacts: evidence });
    expect(s.bridge.applyReviewedDeliverable({ ...scope, run, review }).code).toBe("CONVERSATION_NOT_FOUND");
    expect(s.inbox.listConversations()).toEqual([]);
    const generic = await s.runner.enqueue({
      envelope: {
        jobId: randomUUID(), roleId: "A13", workflowId: randomUUID(), siteId: "site-owner", assetId: "draft",
        trigger: "test", policyVersion: "test", inputArtifactIds: [], capabilityGrantId: s.capabilityGrantId,
        sourceRevision: "test", maxAttempts: 1, deadlineSeconds: 30, idempotencyKey: randomUUID(), expectedOutcome: "test",
      }, forceFixture: true,
    });
    const contentEvidence = s.bridge.collectEvidence({ ...contentScope, objective: "Draft." });
    const genericReview = await s.bridge.reviewRun({ ...contentScope, run: generic, artifacts: contentEvidence });
    expect(s.bridge.applyReviewedDeliverable({ ...contentScope, run: generic, review: genericReview }).code).toBe("DELIVERABLE_MISSING");
  });
});
