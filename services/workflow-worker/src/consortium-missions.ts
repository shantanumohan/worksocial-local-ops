import { createHash, randomUUID } from "node:crypto";
import type { JobEnvelope } from "@worksocial/contracts";
import type { ClaudeRunner, RoleJobRequest, RoleJobResult } from "@worksocial/claude-runner";
import {
  ArtifactTrustLabel, RoleRunStatus, compileInputPackage, getAgentRoleContract,
  isAgentRoleId, validateRoleStructuredOutput, validateTypedDelegation,
  type AgentRoleId, type ArtifactRevisionRef, type CompiledInputPackage,
} from "@worksocial/domain";
import type { ArtifactStore, ConsortiumJournal, StoredArtifactRevision } from "@worksocial/persistence";

export type ConsortiumStatus = "queued" | "running" | "awaiting_review" | "completed" | "failed" | "blocked" | "cancelled" | "interrupted";
export type ConsortiumAttempt = {
  attemptId: string;
  status: "running" | "completed" | "failed" | "interrupted";
  startedAtIso: string;
  finishedAtIso?: string;
  costMinor: number | null;
  costKind: string;
  reservedMinor: number;
  result?: RoleJobResult;
};
export type ConsortiumStep = {
  jobId: string;
  roleId: AgentRoleId;
  parentJobId: string | null;
  depth: number;
  status: ConsortiumStatus;
  summary: string;
  attempts: ConsortiumAttempt[];
  envelope: JobEnvelope;
  inputRefs: ArtifactRevisionRef[];
  inputPackage?: CompiledInputPackage;
  result?: RoleJobResult;
  outputArtifacts: StoredArtifactRevision[];
  expanded: boolean;
  auxiliary: boolean;
  auxiliaryKey?: string;
  hookState: "pending" | "running" | "completed" | "interrupted";
  hookResult?: ConsortiumHookResult;
  ownerAcknowledgementId?: string;
};
export type ConsortiumOwnerAcknowledgement = {
  acknowledgementId: string;
  acknowledgedAtIso: string;
  actor: { userId: string; username: string; role: string };
  jobIds: string[];
  scope: "LOCAL_DRAFT_REVIEW_ONLY";
};
export type ConsortiumHookResult = {
  status?: "awaiting_review" | "blocked";
  code?: string;
  reason?: string;
  records?: Array<{ kind: string; id: string }>;
  artifactRefs?: ArtifactRevisionRef[];
};
export type ConsortiumMission = {
  missionId: string;
  objective: string;
  status: ConsortiumStatus;
  mode: "fixture" | "live";
  createdAtIso: string;
  updatedAtIso: string;
  steps: ConsortiumStep[];
  blocked: Array<{ code: string; reason: string; parentJobId: string; requestId: string | null }>;
  restartSafe: true;
  execution: "FILE_JOURNAL";
  requiresAttention: boolean;
  error?: string;
  idempotencyKey: string;
  requestDigest: string;
  ownerAcknowledgements?: ConsortiumOwnerAcknowledgement[];
};
export type ConsortiumStepContext = {
  missionId: string;
  mode: ConsortiumMission["mode"];
  envelope: JobEnvelope;
  result: RoleJobResult;
  inputPackage: CompiledInputPackage;
  inputArtifacts: ArtifactRevisionRef[];
  artifacts: StoredArtifactRevision[];
  runner: ClaudeRunner;
  isCancelled(): boolean;
};
export type CreateConsortiumMission = {
  objective: string;
  evidenceText?: string;
  rootRoleId?: AgentRoleId;
  mode: "fixture" | "live";
  idempotencyKey: string;
  assetId?: string;
};
export class ConsortiumMissionError extends Error {
  constructor(readonly code: string, readonly statusCode: number, message: string) { super(message); }
}
export type ConsortiumMissionEngine = {
  create(input: CreateConsortiumMission): ConsortiumMission;
  list(): ConsortiumMission[];
  get(id: string): ConsortiumMission | undefined;
  start(id: string): void;
  run(id: string): Promise<void>;
  resume(id: string): ConsortiumMission;
  cancel(id: string): ConsortiumMission;
  acknowledge(id: string, actor: ConsortiumOwnerAcknowledgement["actor"], jobIds: string[]): ConsortiumMission;
  budget(): { limitMinor: number; committedMinor: number; availableMinor: number; unknownAttempts: number };
};

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function copy<T>(value: T): T { return structuredClone(value); }

export function consortiumOwnerReviewReady(mission: ConsortiumMission): boolean {
  const awaiting = mission.steps.filter((step) => step.status === "awaiting_review");
  return mission.status === "awaiting_review" && mission.blocked.length === 0 && awaiting.length > 0 &&
    !mission.steps.some((step) => ["failed", "blocked", "interrupted", "running"].includes(step.status)) &&
    awaiting.every((step) => step.hookState === "completed" && step.hookResult?.code === "OWNER_REVIEW_REQUIRED" &&
      step.hookResult.status === "awaiting_review" && (step.hookResult.records?.length ?? 0) > 0);
}

export function consortiumOwnerReviewJobIds(mission: ConsortiumMission): string[] {
  return consortiumOwnerReviewReady(mission) ? mission.steps.filter((step) => step.status === "awaiting_review").map((step) => step.jobId) : [];
}
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sameJobIds = (a: string[], b: string[]) => a.length === b.length && b.every((id) => a.includes(id));

export function createConsortiumMissionEngine(options: {
  journal: ConsortiumJournal<ConsortiumMission>;
  artifacts: ArtifactStore;
  runner: ClaudeRunner;
  siteId?: string;
  assetId?: string;
  collectEvidence?: (input: { roleId: AgentRoleId; objective: string; ownerEvidenceText: string; delegatedObjective: string; siteId: string; assetId: string; contextId: string }) => ArtifactRevisionRef[];
  onStepCompleted?: (context: ConsortiumStepContext) => Promise<ConsortiumHookResult>;
}): ConsortiumMissionEngine {
  const missions = options.journal.read();
  const active = new Map<string, Promise<void>>();
  let persistenceFailed = false;
  const requireWritable = () => {
    if (persistenceFailed) throw new ConsortiumMissionError("JOURNAL_UNAVAILABLE", 503, "Journal write failed; restart only after storage is repaired");
  };
  const budget = () => {
    const attempts = missions.filter((m) => m.mode === "live").flatMap((m) => m.steps.flatMap((s) => s.attempts));
    const committedMinor = attempts.reduce((sum, a) => sum + (a.costKind === "actual" ? a.costMinor ?? 0 : Math.max(a.reservedMinor, a.costMinor ?? 0)), 0);
    return { limitMinor: 1000, committedMinor, availableMinor: Math.max(0, 1000 - committedMinor),
      unknownAttempts: attempts.filter((a) => a.costKind === "unknown").length };
  };
  const now = () => new Date().toISOString();
  const save = (mission: ConsortiumMission) => {
    requireWritable();
    mission.updatedAtIso = now();
    mission.requiresAttention = ["awaiting_review", "blocked", "failed", "interrupted"].includes(mission.status);
    try { options.journal.write(missions); }
    catch (error) { persistenceFailed = true; throw error; }
  };
  let scrubbedCredentials = false;
  for (const mission of missions) {
    for (const { actor } of mission.ownerAcknowledgements ?? []) {
      const legacy = actor as typeof actor & { sessionId?: string };
      if ("sessionId" in legacy) { delete legacy.sessionId; legacy.role ??= "unrecorded"; scrubbedCredentials = true; }
    }
  }
  if (scrubbedCredentials) options.journal.write(missions);
  for (const mission of missions) {
    let interrupted = mission.status === "running" || mission.status === "queued";
    for (const step of mission.steps) {
      if (step.status === "running") {
        step.status = "interrupted";
        step.summary = "Provider outcome and cost unknown after restart; explicit owner retry required";
        for (const attempt of step.attempts) if (attempt.status === "running") attempt.status = "interrupted";
        interrupted = true;
      }
      if (step.hookState === "running") {
        step.hookState = "interrupted";
        interrupted = true;
      }
    }
    if (interrupted && mission.status !== "cancelled") {
      mission.status = "interrupted";
      mission.error = "Unfinished work recovered. Completed tasks are preserved; owner resume is required. In-flight provider cost may be unknown.";
      save(mission);
    }
  }
  const find = (id: string) => {
    const mission = missions.find((m) => m.missionId === id);
    if (!mission) throw new ConsortiumMissionError("MISSION_NOT_FOUND", 404, "Mission not found");
    return mission;
  };
  const block = (mission: ConsortiumMission, step: ConsortiumStep, code: string, reason: string, requestId: string | null = null) => {
    mission.blocked.push({ code, reason, parentJobId: step.jobId, requestId });
    step.status = "blocked";
    if (mission.status !== "cancelled") mission.status = "blocked";
  };
  const scopedRef = (artifact: StoredArtifactRevision, envelope: JobEnvelope): ArtifactRevisionRef => ({
    artifactId: artifact.artifactId, revision: artifact.revision, checksum: artifact.checksum,
    trustLabel: artifact.trustLabel, kind: artifact.kind, content: artifact.content, byteLength: artifact.byteLength,
    capturedAtIso: artifact.createdAtIso, maxAgeSeconds: 0, allowedGrantIds: [envelope.capabilityGrantId],
  });
  const newStep = (envelope: JobEnvelope, refs: ArtifactRevisionRef[], parent: ConsortiumStep | null, auxiliary = false): ConsortiumStep => ({
    jobId: envelope.jobId, roleId: envelope.roleId as AgentRoleId,
    parentJobId: parent?.jobId ?? null, depth: parent ? parent.depth + 1 : 0,
    status: "queued", summary: "Persisted; not yet executed", attempts: [], envelope,
    inputRefs: copy(refs), outputArtifacts: [], expanded: false, auxiliary, hookState: "pending",
  });
  const persistOutputs = (mission: ConsortiumMission, step: ConsortiumStep) => {
    if (!step.result?.output) return;
    const output = validateRoleStructuredOutput(step.result.output, { expectedRoleId: step.roleId, expectedJobId: step.jobId });
    if (!output.ok) { block(mission, step, output.code, output.reason); return; }
    const deliverables = (output.output as typeof output.output & {
      deliverables?: Array<{ artifactId: string; kind: string; title: string; content: string }>;
    }).deliverables ?? [];
    if (deliverables.some((item) => !getAgentRoleContract(step.roleId).outputKinds.includes(item.kind))) {
      block(mission, step, "OUTPUT_KIND_UNSUPPORTED", "Deliverable kind is not declared by its actual author role");
      return;
    }
    step.outputArtifacts = deliverables.map((item, index) => options.artifacts.put({
      // A model controls neither store identity nor mission/site/asset scope.
      artifactId: `consortium-${mission.missionId}-${step.jobId}-${index}`,
      revision: `run-${step.result!.runId}`,
      kind: item.kind, content: item.content, trustLabel: ArtifactTrustLabel.UNTRUSTED_SOURCE,
      createdAtIso: step.result!.finishedAtIso,
      metadata: { missionId: mission.missionId, siteId: step.envelope.siteId, assetId: step.envelope.assetId,
        jobId: step.jobId, runId: step.result!.runId, claimedArtifactId: item.artifactId, title: item.title },
    }));
  };
  const invoke = async (mission: ConsortiumMission, step: ConsortiumStep, supplied?: RoleJobRequest) => {
    if (mission.status === "cancelled") throw new ConsortiumMissionError("MISSION_CANCELLED", 409, "Mission cancelled");
    const compiled = compileInputPackage({
      packageId: `package-${step.jobId}`, roleId: step.roleId, capabilityGrantId: step.envelope.capabilityGrantId,
      sourceRevision: step.envelope.sourceRevision, nowIso: now(), artifacts: step.inputRefs,
    });
    if (!compiled.ok) {
      step.status = "blocked"; step.summary = compiled.reason;
      block(mission, step, compiled.code, compiled.reason); save(mission); return;
    }
    step.inputPackage = compiled.package;
    const reservedMinor = mission.mode === "fixture" ? 0 : Math.min(100, getAgentRoleContract(step.roleId).resourceLimits.maxBudgetMinor);
    if (budget().availableMinor < reservedMinor) {
      step.status = "blocked"; step.summary = "Persistent live-call reservation cap reached; unknown costs remain held";
      block(mission, step, "BUDGET_EXHAUSTED", step.summary); save(mission); return;
    }
    const attempt: ConsortiumAttempt = { attemptId: randomUUID(), status: "running", startedAtIso: now(), costMinor: null, costKind: "unknown", reservedMinor };
    step.attempts.push(attempt); step.status = "running"; step.summary = "Provider invocation in progress";
    save(mission);
    try {
      const result = await options.runner.enqueue({
        ...supplied, envelope: { ...step.envelope, idempotencyKey: `${step.envelope.idempotencyKey}/attempt/${step.attempts.length}` },
        compiledPackage: step.inputPackage, forceFixture: mission.mode === "fixture", requireLive: mission.mode === "live",
      });
      step.result = result;
      attempt.result = result;
      attempt.finishedAtIso = now(); attempt.costMinor = result.costMinor; attempt.costKind = result.costKind;
      attempt.status = "completed";
      step.summary = result.summary;
      step.status = result.status === RoleRunStatus.SUCCEEDED ? "completed"
        : result.status === RoleRunStatus.AWAITING_REVIEW ? "awaiting_review" : "failed";
      if ((mission.mode === "fixture") !== (result.executionMode === "fixture")) {
        step.status = "blocked";
        block(mission, step, "EXECUTION_MODE_MISMATCH", "All calls must use the mission's pinned execution mode");
      } else if (result.roleId !== step.roleId || result.jobId !== step.jobId ||
        result.deniedEffects.length > 0 || result.deniedDelegations.length > 0 || result.permissionBypassUsed !== false) {
        step.status = "blocked";
        block(mission, step, "PARENT_NOT_TRUSTED", "Run identity or policy checks failed");
      } else {
        persistOutputs(mission, step);
      }
      save(mission);
    } catch {
      attempt.status = "failed"; attempt.finishedAtIso = now();
      step.status = "failed"; step.summary = "Runner failed; provider outcome and cost may be unknown";
      save(mission);
    }
  };
  const auxiliaryRunner = (mission: ConsortiumMission, parent: ConsortiumStep): ClaudeRunner => ({
    ...options.runner,
    async enqueue(request) {
      if (request.envelope.roleId !== "A25") throw new Error("Only independent A25 review is allowed through the review hook");
      const key = digest({ parent: parent.jobId, idempotencyKey: request.envelope.idempotencyKey,
        reviewContext: request.reviewContext, packageDigest: request.compiledPackage?.packageDigest });
      let step = mission.steps.find((s) => s.auxiliaryKey === key);
      if (!step) {
        if (mission.steps.length >= 30) throw new Error("Mission run cap reached");
        const refs = request.compiledPackage?.entries.map((entry): ArtifactRevisionRef => ({
          ...entry, capturedAtIso: request.compiledPackage!.compiledAtIso,
          maxAgeSeconds: 0, allowedGrantIds: [request.envelope.capabilityGrantId],
        })) ?? [];
        step = newStep(request.envelope, refs, parent, true); step.auxiliaryKey = key;
        mission.steps.push(step); save(mission);
      }
      if (step.result && (step.status === "completed" || step.status === "awaiting_review")) return copy(step.result);
      if (step.status !== "queued") throw new Error("Unfinished review requires explicit owner retry");
      await invoke(mission, step, request);
      if (!step.result || !["completed", "awaiting_review"].includes(step.status)) throw new Error("Independent review did not complete");
      return copy(step.result);
    },
  });
  const expand = (mission: ConsortiumMission, parent: ConsortiumStep) => {
    if (parent.expanded || !parent.result || parent.status !== "completed") return;
    parent.expanded = true;
    const validated = validateRoleStructuredOutput(parent.result.output, { expectedRoleId: parent.roleId, expectedJobId: parent.jobId });
    if (!validated.ok) { block(mission, parent, validated.code, validated.reason); return; }
    if ((validated.output.status !== "ok" || validated.output.proposedEffects.length) && !parent.ownerAcknowledgementId) {
      block(mission, parent, "PARENT_NOT_READY", "Parent requires review or failed its task"); return;
    }
    const lineage: string[] = [parent.roleId];
    let ancestor = parent;
    while (ancestor.parentJobId) {
      ancestor = mission.steps.find((s) => s.jobId === ancestor.parentJobId)!;
      lineage.push(ancestor.roleId);
    }
    const evidence = new Map(parent.inputRefs.map((ref) => [ref.artifactId, ref]));
    for (const stored of parent.outputArtifacts) {
      if (stored.metadata.missionId === mission.missionId && stored.metadata.siteId === parent.envelope.siteId &&
        stored.metadata.assetId === parent.envelope.assetId) {
        const ref = scopedRef(stored, parent.envelope);
        evidence.set(stored.artifactId, ref);
        // Resolve a claimed ID only to this parent's persisted deliverable, never a global lookup.
        const claimed = stored.metadata.claimedArtifactId;
        if (claimed && !evidence.has(claimed)) evidence.set(claimed, ref);
      }
    }
    const seen = new Set<string>();
    let fanout = 0;
    for (const emitted of validated.output.taskRequests) {
      const task = { ...emitted, parentDepth: parent.depth };
      if (seen.has(task.requestId)) { block(mission, parent, "DUPLICATE_REQUEST", "Duplicate parent request ID", task.requestId); continue; }
      seen.add(task.requestId);
      const decision = validateTypedDelegation(task, { currentFanout: fanout });
      if (!decision.ok) { block(mission, parent, decision.code, decision.reason, task.requestId); continue; }
      if (lineage.includes(task.toRoleId)) { block(mission, parent, "DELEGATION_CYCLE", "Cannot delegate to an ancestor role", task.requestId); continue; }
      if (task.inputArtifactIds.some((id) => !evidence.has(id))) { block(mission, parent, "EVIDENCE_OUT_OF_SCOPE", "Child inputs must resolve to authorized parent input or engine-persisted output", task.requestId); continue; }
      if (mission.steps.length >= 30) { block(mission, parent, "MISSION_RUN_LIMIT", "A mission is limited to 30 calls including reviews", task.requestId); continue; }
      fanout++;
      const limits = getAgentRoleContract(task.toRoleId).resourceLimits;
      const refs = task.inputArtifactIds.map((id) => evidence.get(id)!);
      const ownerSource = JSON.parse(mission.steps[0]!.inputRefs[0]!.content!) as { ownerProvidedEvidenceText: string };
      const childJobId = randomUUID();
      const scoped = options.collectEvidence?.({
        roleId: task.toRoleId, objective: mission.objective, ownerEvidenceText: ownerSource.ownerProvidedEvidenceText,
        delegatedObjective: task.objective, siteId: parent.envelope.siteId, assetId: parent.envelope.assetId, contextId: childJobId,
      }) ?? [];
      for (const ref of scoped) {
        if (!refs.some((existing) => existing.artifactId === ref.artifactId)) {
          refs.push({ ...ref, allowedGrantIds: [...ref.allowedGrantIds, parent.envelope.capabilityGrantId] });
        }
      }
      const envelope: JobEnvelope = {
        ...parent.envelope, jobId: childJobId, roleId: task.toRoleId, inputArtifactIds: refs.map((r) => r.artifactId),
        maxAttempts: Math.min(parent.envelope.maxAttempts, limits.maxAttempts),
        deadlineSeconds: Math.min(parent.envelope.deadlineSeconds, limits.maxDeadlineSeconds),
        idempotencyKey: `${parent.envelope.idempotencyKey}/${task.requestId}`, expectedOutcome: task.objective,
      };
      mission.steps.push(newStep(envelope, refs, parent));
    }
  };
  const execute = async (mission: ConsortiumMission) => {
    mission.status = "running"; delete mission.error; save(mission);
    for (let index = 0; index < mission.steps.length; index++) {
      const step = mission.steps[index]!;
      if ((mission.status as ConsortiumStatus) === "cancelled") return;
      if (step.auxiliary) continue;
      if (step.status === "queued") await invoke(mission, step);
      if ((mission.status as ConsortiumStatus) === "cancelled") return;
      if (step.result && step.inputPackage && ["completed", "awaiting_review"].includes(step.status) && step.hookState === "pending") {
        step.hookState = "running"; save(mission);
        try {
          step.hookResult = options.onStepCompleted ? await options.onStepCompleted({
            missionId: mission.missionId, mode: mission.mode, envelope: copy(step.envelope), result: copy(step.result),
            inputPackage: copy(step.inputPackage), artifacts: copy(step.outputArtifacts), runner: auxiliaryRunner(mission, step),
            inputArtifacts: copy(step.inputRefs),
            isCancelled: () => mission.status === "cancelled",
          }) : {};
          step.hookState = "completed";
          if (step.hookResult.status) step.status = step.hookResult.status;
          if (step.hookResult.reason) step.summary = step.hookResult.reason;
          if (step.hookResult.status === "blocked") block(mission, step, step.hookResult.code ?? "WORKFLOW_BLOCKED", step.summary);
        } catch {
          step.hookState = "interrupted";
          if ((mission.status as ConsortiumStatus) === "cancelled") { save(mission); return; }
          mission.status = "interrupted";
          mission.error = "Workflow hook interrupted; explicit retry required, review outcome/cost may be unknown";
          save(mission); return;
        }
        save(mission);
      }
      if ((mission.status as ConsortiumStatus) === "cancelled") return;
      expand(mission, step); save(mission);
      if (mission.blocked.length || step.status === "failed") break;
    }
    if ((mission.status as ConsortiumStatus) === "cancelled") return;
    mission.status = mission.blocked.length || mission.steps.some((s) => s.status === "blocked") ? "blocked"
      : mission.steps.some((s) => s.status === "failed") ? "failed"
      : mission.steps.some((s) => s.status === "interrupted") ? "interrupted"
      : mission.steps.some((s) => s.status === "awaiting_review") ? "awaiting_review" : "completed";
    save(mission);
  };
  const engine: ConsortiumMissionEngine = {
    budget,
    create(input) {
      requireWritable();
      if (typeof input.objective !== "string" || !input.objective.trim() || input.objective.length > 4000 ||
        (input.evidenceText !== undefined && (typeof input.evidenceText !== "string" || Buffer.byteLength(input.evidenceText) > 64000)) ||
        !["fixture", "live"].includes(input.mode) || typeof input.idempotencyKey !== "string" ||
        (input.assetId !== undefined && (typeof input.assetId !== "string" || !input.assetId.trim() || input.assetId.length > 200)) ||
        !input.idempotencyKey.trim() || input.idempotencyKey.length > 200 || !isAgentRoleId(input.rootRoleId ?? "A01")) {
        throw new ConsortiumMissionError("INVALID_MISSION", 400, "Valid objective (1–4000 characters), evidence (≤64000 bytes), mode, role and idempotency key required");
      }
      const rootRoleId = input.rootRoleId ?? "A01";
      const requestDigest = digest({ objective: input.objective, evidenceText: input.evidenceText ?? "", rootRoleId, mode: input.mode, assetId: input.assetId ?? "" });
      const existing = missions.find((m) => m.idempotencyKey === input.idempotencyKey);
      if (existing) {
        if (existing.requestDigest !== requestDigest) throw new ConsortiumMissionError("IDEMPOTENCY_CONFLICT", 409, "Idempotency key belongs to a different request");
        return copy(existing);
      }
      const missionId = randomUUID();
      const limits = getAgentRoleContract(rootRoleId).resourceLimits;
      const envelope: JobEnvelope = {
        jobId: randomUUID(), roleId: rootRoleId, workflowId: missionId, siteId: options.siteId ?? "worksocial",
        assetId: input.assetId ?? options.assetId ?? "owner-workspace", trigger: "owner_goal", policyVersion: "consortium-file-journal-v1",
        inputArtifactIds: [], capabilityGrantId: `read-only-${missionId}`, sourceRevision: "owner-mission-v1",
        maxAttempts: Math.min(2, limits.maxAttempts), deadlineSeconds: Math.min(120, limits.maxDeadlineSeconds),
        idempotencyKey: `consortium/${missionId}/root`, expectedOutcome: input.objective,
      };
      const evidence = options.artifacts.put({
        artifactId: `owner-evidence-${missionId}`, revision: "owner-1", trustLabel: ArtifactTrustLabel.UNTRUSTED_SOURCE,
        kind: getAgentRoleContract(rootRoleId).inputKinds[0]!, content: JSON.stringify({
          ownerProvidedObjective: input.objective, ownerProvidedEvidenceText: input.evidenceText ?? "",
          scope: { siteId: envelope.siteId, assetId: envelope.assetId }, source: "owner_supplied_unverified",
        }),
        createdAtIso: now(), metadata: { missionId, siteId: envelope.siteId, assetId: envelope.assetId, origin: "owner_supplied" },
      });
      const refs = [scopedRef(evidence, envelope)];
      for (const ref of options.collectEvidence?.({
        roleId: rootRoleId, objective: input.objective, ownerEvidenceText: input.evidenceText ?? "",
        delegatedObjective: input.objective, siteId: envelope.siteId, assetId: envelope.assetId, contextId: envelope.jobId,
      }) ?? []) {
        refs.push({ ...ref, allowedGrantIds: [...ref.allowedGrantIds, envelope.capabilityGrantId] });
      }
      envelope.inputArtifactIds = refs.map((r) => r.artifactId);
      const mission: ConsortiumMission = {
        missionId, objective: input.objective, status: "queued", mode: input.mode, createdAtIso: now(), updatedAtIso: now(),
        steps: [newStep(envelope, refs, null)], blocked: [], restartSafe: true, execution: "FILE_JOURNAL", requiresAttention: false,
        idempotencyKey: input.idempotencyKey, requestDigest,
      };
      missions.unshift(mission); save(mission); return copy(mission);
    },
    list: () => copy(missions),
    get: (id) => { const mission = missions.find((m) => m.missionId === id); return mission ? copy(mission) : undefined; },
    start(id) { setImmediate(() => { void engine.run(id); }); },
    run(id) {
      if (persistenceFailed) return Promise.resolve();
      const running = active.get(id);
      if (running) return running;
      const mission = find(id);
      if (mission.status !== "queued") return Promise.resolve();
      const pending = execute(mission).catch(() => {
        if (mission.status !== "cancelled") {
          mission.status = "interrupted"; mission.error = "Execution interrupted; inspect persisted attempts before retry";
          if (!persistenceFailed) save(mission);
        }
      }).finally(() => active.delete(id));
      active.set(id, pending); return pending;
    },
    resume(id) {
      requireWritable();
      const mission = find(id);
      if (active.has(id)) throw new ConsortiumMissionError("MISSION_ACTIVE", 409, "Mission is still running");
      if (["blocked", "awaiting_review", "completed", "cancelled"].includes(mission.status)) return copy(mission);
      if (mission.steps.some((step) => ["failed", "interrupted"].includes(step.status) && step.attempts.length >= step.envelope.maxAttempts)) {
        throw new ConsortiumMissionError("ATTEMPT_LIMIT", 409, "Role attempt limit reached; completed work remains preserved");
      }
      for (const step of mission.steps) {
        if (["failed", "interrupted"].includes(step.status)) {
          step.status = "queued"; delete step.result;
        }
        if (step.hookState === "interrupted") step.hookState = "pending";
      }
      mission.status = "queued"; delete mission.error; save(mission);
      return copy(mission);
    },
    cancel(id) {
      requireWritable();
      const mission = find(id);
      if (mission.status !== "completed") {
        mission.status = "cancelled";
        for (const step of mission.steps) if (step.status === "queued") step.status = "cancelled";
        save(mission);
      }
      return copy(mission);
    },
    acknowledge(id, actor, jobIds) {
      requireWritable();
      if (!Array.isArray(jobIds) || jobIds.length === 0 || jobIds.length > 30 || new Set(jobIds).size !== jobIds.length ||
        !jobIds.every((jobId) => typeof jobId === "string" && JOB_ID.test(jobId))) {
        throw new ConsortiumMissionError("INVALID_ACKNOWLEDGEMENT", 400, "Acceptance must name 1–30 unique reviewed job IDs");
      }
      const mission = find(id);
      if ((mission.ownerAcknowledgements ?? []).some((recorded) => sameJobIds(recorded.jobIds, jobIds))) return copy(mission);
      if (active.has(id)) throw new ConsortiumMissionError("MISSION_ACTIVE", 409, "Mission is still running");
      if (!consortiumOwnerReviewReady(mission)) {
        throw new ConsortiumMissionError("OWNER_REVIEW_NOT_READY", 409, "Only independently reviewed saved local drafts can be acknowledged; missing or rejected A25 review cannot be bypassed");
      }
      const awaiting = mission.steps.filter((step) => step.status === "awaiting_review");
      if (!sameJobIds(awaiting.map((step) => step.jobId), jobIds)) {
        throw new ConsortiumMissionError("OWNER_REVIEW_CHANGED", 409, "The drafts awaiting review changed; read the current drafts before accepting");
      }
      const acknowledgement: ConsortiumOwnerAcknowledgement = {
        acknowledgementId: randomUUID(), acknowledgedAtIso: now(),
        actor: { userId: actor.userId, username: actor.username, role: actor.role },
        jobIds: awaiting.map((step) => step.jobId), scope: "LOCAL_DRAFT_REVIEW_ONLY",
      };
      mission.ownerAcknowledgements = [...mission.ownerAcknowledgements ?? [], acknowledgement];
      for (const step of awaiting) {
        step.ownerAcknowledgementId = acknowledgement.acknowledgementId;
        step.status = "completed";
        step.summary = "Owner accepted the reviewed local draft; no publication, send or release was authorized";
      }
      mission.status = "queued"; save(mission);
      return copy(mission);
    },
  };
  return engine;
}
