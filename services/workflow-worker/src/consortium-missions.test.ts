import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClaudeRunner, type RoleJobRequest, type RoleJobResult } from "@worksocial/claude-runner";
import { createFileArtifactStore, createFileConsortiumJournal } from "@worksocial/persistence";
import { RoleRunStatus, compileInputPackage, getAgentRoleContract, type AgentRoleId, type TypedTaskRequest } from "@worksocial/domain";
import { createConsortiumMissionEngine, consortiumOwnerReviewJobIds, consortiumOwnerReviewReady, type ConsortiumMission } from "./consortium-missions.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function directory() { const dir = mkdtempSync(join(tmpdir(), "consortium-journal-")); dirs.push(dir); return dir; }
function task(fromRoleId: AgentRoleId, toRoleId: AgentRoleId, id = "child", artifactId: string | null = "child-evidence"): TypedTaskRequest {
  return { requestId: id, fromRoleId, toRoleId, objective: `Do ${toRoleId}`, parentDepth: 0, inputArtifactIds: artifactId ? [artifactId] : [] };
}
function worker(handler?: (request: RoleJobRequest, result: RoleJobResult) => RoleJobResult | Promise<RoleJobResult>) {
  const runner = createClaudeRunner({ workspaceRoot: process.cwd(), forceFixture: true });
  const original = runner.enqueue.bind(runner);
  vi.spyOn(runner, "enqueue").mockImplementation(async (request) => {
    const result = await original({ ...request, requireLive: false, forceFixture: true });
    const clean: RoleJobResult = { ...result, status: RoleRunStatus.SUCCEEDED, deniedEffects: [], deniedDelegations: [],
      output: { ...result.output!, status: "ok", proposedEffects: [], taskRequests: [], deliverables: [] } };
    return handler ? handler(request, clean) : clean;
  });
  return runner;
}
function setup(dir = directory(), runner = worker(), extra: Partial<Parameters<typeof createConsortiumMissionEngine>[0]> = {}) {
  const journal = createFileConsortiumJournal<ConsortiumMission>(dir);
  const artifacts = createFileArtifactStore(dir);
  return { runner, artifacts, journal, dir, engine: createConsortiumMissionEngine({ journal, artifacts, runner, ...extra }) };
}
const create = (engine: ReturnType<typeof setup>["engine"], overrides: Partial<Parameters<typeof engine.create>[0]> = {}) =>
  engine.create({ objective: "Prepare grounded work", mode: "fixture", idempotencyKey: "owner-request", ...overrides });
function branch(result: RoleJobResult, tasks: TypedTaskRequest[], kind = getAgentRoleContract(result.roleId).outputKinds[0]!): RoleJobResult {
  return { ...result, output: { ...result.output!, taskRequests: tasks, deliverables: [
    { artifactId: "child-evidence", kind, title: "Actual persisted evidence", content: "Source content, not merely an output ID" },
  ] } };
}
function recordedFixtureEvidence(dir: string): NonNullable<Parameters<typeof createConsortiumMissionEngine>[0]["collectEvidence"]> {
  return (input) => {
    const stored = createFileArtifactStore(dir).put({
      artifactId: `controlled-fixture-${input.roleId}`, kind: getAgentRoleContract(input.roleId).inputKinds[0]!,
      content: "Controlled recorded test input, not a live observation", trustLabel: "untrusted_source", createdAtIso: new Date().toISOString(),
    });
    return [{ ...stored, capturedAtIso: stored.createdAtIso, maxAgeSeconds: 0, allowedGrantIds: [] }];
  };
}

describe("FILE_JOURNAL consortium missions", () => {
  it("records before ack, coalesces identical creates and rejects mismatched bodies after restart", () => {
    const { engine, dir, runner } = setup();
    const first = create(engine, { evidenceText: "Unverified owner notes" });
    expect(runner.enqueue).not.toHaveBeenCalled();
    expect(JSON.parse(readFileSync(join(dir, "consortium-missions.json"), "utf8")).missions[0].missionId).toBe(first.missionId);
    expect(create(engine, { evidenceText: "Unverified owner notes" }).missionId).toBe(first.missionId);
    expect(() => create(engine, { objective: "Changed objective" })).toThrow("different request");
    const recovered = setup(dir);
    expect(create(recovered.engine, { evidenceText: "Unverified owner notes" }).missionId).toBe(first.missionId);
    expect(recovered.engine.list()).toHaveLength(1);
    expect(recovered.engine.get(first.missionId)?.status).toBe("interrupted");
  });

  it("compiles actual owner content as untrusted, persists exact outputs and never reruns completed tasks", async () => {
    const { engine, runner, dir } = setup(undefined, worker((_request, result) => ({
      ...result, output: { ...result.output!, deliverables: [{ artifactId: "../../claimed-global", kind: "mission_plan", title: "Plan", content: "Actual plan" }] },
    })));
    const mission = create(engine, { evidenceText: "Owner-supplied context" });
    await engine.run(mission.missionId);
    const saved = engine.get(mission.missionId)!;
    expect(saved).toMatchObject({ execution: "FILE_JOURNAL", restartSafe: true, status: "completed" });
    expect(saved.steps[0]?.inputPackage?.entries[0]).toMatchObject({ trustLabel: "untrusted_source", instructionEligible: false });
    expect(saved.steps[0]?.inputPackage?.entries[0]?.content).toContain("Owner-supplied context");
    expect(saved.steps[0]?.outputArtifacts[0]).toMatchObject({ content: "Actual plan", metadata: { missionId: mission.missionId } });
    expect(saved.steps[0]?.outputArtifacts[0]?.artifactId).not.toContain("../");
    expect(saved.steps[0]?.attempts[0]?.result).toEqual(saved.steps[0]?.result);
    const next = setup(dir);
    next.engine.resume(mission.missionId);
    await next.engine.run(mission.missionId);
    expect(next.runner.enqueue).not.toHaveBeenCalled();
    expect(runner.enqueue).toHaveBeenCalledOnce();
  });

  it("persists the task graph and recovers an interrupted child without rerunning its completed parent", async () => {
    const dir = directory();
    let childStarted!: () => void;
    const started = new Promise<void>((resolve) => { childStarted = resolve; });
    const runner = worker((request, result) => {
      if (request.envelope.roleId === "A12") return branch(result, [task("A12", "A13")], "content_brief");
      childStarted();
      return new Promise<RoleJobResult>(() => {});
    });
    const original = setup(dir, runner);
    const mission = create(original.engine, { rootRoleId: "A12" });
    void original.engine.run(mission.missionId);
    await started;
    const restarted = setup(dir);
    const recovered = restarted.engine.get(mission.missionId)!;
    expect(recovered.status).toBe("interrupted");
    expect(recovered.steps.map((s) => s.status)).toEqual(["completed", "interrupted"]);
    expect(recovered.steps[1]?.attempts[0]).toMatchObject({ status: "interrupted", costMinor: null, costKind: "unknown" });
    await restarted.engine.run(mission.missionId);
    expect(restarted.runner.enqueue).not.toHaveBeenCalled();
    restarted.engine.resume(mission.missionId);
    await restarted.engine.run(mission.missionId);
    expect(restarted.runner.enqueue).toHaveBeenCalledOnce();
    expect(restarted.engine.get(mission.missionId)?.steps.map((s) => s.attempts.length)).toEqual([1, 2]);
    expect(restarted.engine.get(mission.missionId)?.status).toBe("completed");
    expect(restarted.engine.get(mission.missionId)?.steps[1]?.inputPackage?.entries[0]?.content).toBe("Source content, not merely an output ID");
  });

  it("cancels while the parent runs and never schedules children afterward", async () => {
    let release!: (result: RoleJobResult) => void;
    let baseline!: RoleJobResult;
    let announce!: () => void;
    const started = new Promise<void>((resolve) => { announce = resolve; });
    const { engine, runner } = setup(undefined, worker((_request, result) => {
      baseline = branch(result, [task("A01", "A19")]); announce();
      return new Promise((resolve) => { release = resolve; });
    }));
    const mission = create(engine);
    const pending = engine.run(mission.missionId);
    await started;
    engine.cancel(mission.missionId);
    release(baseline);
    await pending;
    expect(engine.get(mission.missionId)?.status).toBe("cancelled");
    expect(engine.get(mission.missionId)?.steps).toHaveLength(1);
    expect(runner.enqueue).toHaveBeenCalledOnce();
  });

  it("does not invoke even the root when cancelled before execution", async () => {
    const { engine, runner } = setup();
    const mission = create(engine); engine.cancel(mission.missionId); await engine.run(mission.missionId);
    expect(runner.enqueue).not.toHaveBeenCalled();
  });

  it("records failed/unknown-cost attempts and only retries explicitly within the role cap", async () => {
    const { engine, runner } = setup(undefined, worker(() => { throw new Error("worker lost"); }));
    const mission = create(engine);
    await engine.run(mission.missionId);
    expect(engine.get(mission.missionId)?.status).toBe("failed");
    expect(engine.get(mission.missionId)?.steps[0]?.attempts[0]).toMatchObject({ status: "failed", costMinor: null, costKind: "unknown" });
    await engine.run(mission.missionId); expect(runner.enqueue).toHaveBeenCalledOnce();
    engine.resume(mission.missionId); await engine.run(mission.missionId);
    expect(runner.enqueue).toHaveBeenCalledTimes(2);
    expect(() => engine.resume(mission.missionId)).toThrow("limit");
  });

  it.each(["fixture", "live"] as const)("pins every %s call and blocks mismatched substitutes", async (mode) => {
    const runner = worker((_request, result) => ({ ...result, executionMode: mode === "live" ? "fixture" : "live_cli" }));
    const { engine } = setup(undefined, runner);
    const mission = create(engine, { mode });
    await engine.run(mission.missionId);
    expect(runner.enqueue).toHaveBeenCalledWith(expect.objectContaining({ forceFixture: mode === "fixture", requireLive: mode === "live" }));
    expect(engine.get(mission.missionId)?.blocked[0]?.code).toBe("EXECUTION_MODE_MISMATCH");
  });

  it.each([
    ["issuer", (result: RoleJobResult) => branch(result, [task("A19", "A12")]), "FROM_ROLE_MISMATCH"],
    ["scope", (result: RoleJobResult) => branch(result, [task("A01", "A19", "child", "another-mission")]), "EVIDENCE_OUT_OF_SCOPE"],
    ["cycle", (result: RoleJobResult) => branch(result, [task("A01", "A01")]), "SELF_DELEGATION"],
  ])("blocks a forged %s without running children", async (_label, modify, expectedCode) => {
    const { engine, runner } = setup(undefined, worker((_request, result) => (modify as (r: RoleJobResult) => RoleJobResult)(result)));
    const mission = create(engine); await engine.run(mission.missionId);
    expect(engine.get(mission.missionId)?.blocked[0]?.code).toBe(expectedCode);
    expect(runner.enqueue).toHaveBeenCalledOnce();
  });

  it("enforces actual depth, rather than a model's claimed parentDepth", async () => {
    const dir = directory();
    const runner = worker((request, result) => {
      const role = request.envelope.roleId;
      return role === "A01" ? branch(result, [task("A01", "A19", "next", null)])
        : role === "A19" ? branch(result, [task("A19", "A23", "next", null)])
        : branch(result, [task("A23", "A24", "next", null)]);
    });
    const { engine } = setup(dir, runner, { collectEvidence: recordedFixtureEvidence(dir) });
    const mission = create(engine); await engine.run(mission.missionId);
    expect(engine.get(mission.missionId)?.steps.map((s) => s.depth)).toEqual([0, 1, 2]);
    expect(engine.get(mission.missionId)?.blocked[0]?.code).toBe("UNCONTROLLED_RECURSION");
  });

  it("enforces ancestor cycles and role fanout", async () => {
    const runner = worker((request, result) => request.envelope.roleId === "A01"
      ? branch(result, Array.from({ length: 9 }, (_, i) => task("A01", "A19", `child-${i}`)))
      : branch(result, [task("A19", "A01")], "owner_goal"));
    const { engine } = setup(undefined, runner);
    const mission = create(engine); await engine.run(mission.missionId);
    expect(engine.get(mission.missionId)?.steps).toHaveLength(9);
    expect(engine.get(mission.missionId)?.blocked[0]?.code).toBe("FANOUT_EXCEEDED");
    // A separate valid one-child branch reaches the cycle guard.
    const cycleDir = directory();
    const cycle = setup(cycleDir, worker((request, result) => request.envelope.roleId === "A01"
      ? branch(result, [task("A01", "A19", "next", null)]) : branch(result, [task("A19", "A01", "next", null)])),
    { collectEvidence: recordedFixtureEvidence(cycleDir) });
    const second = create(cycle.engine); await cycle.engine.run(second.missionId);
    expect(cycle.engine.get(second.missionId)?.blocked[0]?.code).toBe("DELEGATION_CYCLE");
  });

  it("keeps rejected reviews blocked on resume without reexecuting model tasks", async () => {
    const { engine, runner } = setup(undefined, worker(), {
      onStepCompleted: async () => ({ status: "blocked", code: "REVIEW_REJECTED", reason: "Evidence does not support proposal" }),
    });
    const mission = create(engine); await engine.run(mission.missionId);
    engine.resume(mission.missionId); await engine.run(mission.missionId);
    expect(engine.get(mission.missionId)?.status).toBe("blocked");
    expect(engine.get(mission.missionId)?.blocked[0]?.code).toBe("REVIEW_REJECTED");
    expect(runner.enqueue).toHaveBeenCalledOnce();
    expect(() => engine.acknowledge(mission.missionId, { userId: "owner", username: "owner", role: "owner" }, [mission.steps[0]!.jobId])).toThrow("cannot be bypassed");
  });

  it("holds unknown live reservations across restart and refuses calls beyond the cap", async () => {
    const dir = directory();
    const runner = worker((_request, result) => ({ ...result, executionMode: "live_cli", costKind: "unknown", costMinor: 0 }));
    const { engine } = setup(dir, runner);
    for (let index = 0; index < 11; index++) {
      const mission = create(engine, { mode: "live", idempotencyKey: `request-${index}` }); await engine.run(mission.missionId);
    }
    expect(runner.enqueue).toHaveBeenCalledTimes(10);
    expect(engine.list()[0]?.blocked[0]?.code).toBe("BUDGET_EXHAUSTED");
    expect(setup(dir).engine.budget()).toEqual({ limitMinor: 1000, committedMinor: 1000, availableMinor: 0, unknownAttempts: 10 });
  });

  it.each(["during-provider", "after-provider"] as const)("recovers an A25 review %s without rerunning completed tasks", async (boundary) => {
    const dir = directory();
    let reached!: () => void;
    const checkpoint = new Promise<void>((resolve) => { reached = resolve; });
    const authorRunner = worker((request, result) => {
      if (request.envelope.roleId === "A25" && boundary === "during-provider") {
        reached(); return new Promise<RoleJobResult>(() => {});
      }
      return result;
    });
    let firstProcess = true;
    const hook: NonNullable<Parameters<typeof createConsortiumMissionEngine>[0]["onStepCompleted"]> = async (context) => {
      const compiled = compileInputPackage({
        packageId: "bound-review-package", roleId: "A25", capabilityGrantId: context.envelope.capabilityGrantId,
        sourceRevision: context.envelope.sourceRevision, nowIso: new Date().toISOString(),
        artifacts: context.inputArtifacts.map((ref) => ({ ...ref, kind: "evidence_pack" })),
      });
      if (!compiled.ok) throw new Error(compiled.reason);
      await context.runner.enqueue({
        envelope: { ...context.envelope, jobId: "00000000-0000-4000-8000-000000000001", roleId: "A25",
          idempotencyKey: "deterministic-bound-review", inputArtifactIds: compiled.package.entries.map((e) => e.artifactId), maxAttempts: 2 },
        compiledPackage: compiled.package,
      });
      if (firstProcess && boundary === "after-provider") {
        reached(); await new Promise<void>(() => {});
      }
      return { status: "awaiting_review", code: "OWNER_REVIEW_REQUIRED", reason: "Controlled test hook only; not model approval" };
    };
    const original = setup(dir, authorRunner, { onStepCompleted: hook });
    const mission = create(original.engine, { rootRoleId: "A13" });
    void original.engine.run(mission.missionId);
    await checkpoint;
    firstProcess = false;
    const restarted = setup(dir, worker(), { onStepCompleted: hook });
    expect(restarted.engine.get(mission.missionId)?.status).toBe("interrupted");
    restarted.engine.resume(mission.missionId);
    await restarted.engine.run(mission.missionId);
    const recovered = restarted.engine.get(mission.missionId)!;
    expect(recovered.status).toBe("awaiting_review");
    expect(recovered.steps.map((s) => s.roleId)).toEqual(["A13", "A25"]);
    expect(recovered.steps[0]?.attempts).toHaveLength(1);
    expect(restarted.runner.enqueue).toHaveBeenCalledTimes(boundary === "during-provider" ? 1 : 0);
    if (boundary === "during-provider") {
      expect(recovered.steps[1]?.attempts).toHaveLength(2);
      expect(restarted.runner.enqueue).toHaveBeenCalledWith(expect.objectContaining({
        envelope: expect.objectContaining({ idempotencyKey: "deterministic-bound-review/attempt/2" }),
      }));
    } else expect(recovered.steps[1]?.attempts).toHaveLength(1);
  });

  it("fails closed after a journal write failure instead of acknowledging an in-memory-only duplicate", async () => {
    const { dir, runner, artifacts } = setup();
    const write = vi.fn(() => { throw new Error("disk full"); });
    const engine = createConsortiumMissionEngine({ journal: { read: () => [], write }, artifacts, runner });
    expect(() => create(engine)).toThrow("disk full");
    expect(() => create(engine)).toThrow("Journal write failed");
    await engine.run(engine.list()[0]!.missionId);
    expect(runner.enqueue).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledOnce();
    expect(createFileConsortiumJournal<ConsortiumMission>(dir).read()).toEqual([]);
  });

  it("rejects invented author output kinds before persistence or child scope expansion", async () => {
    const { engine } = setup(undefined, worker((_request, result) => branch(result, [task("A01", "A19")], "approved_facts")));
    const mission = create(engine); await engine.run(mission.missionId);
    expect(engine.get(mission.missionId)?.blocked[0]?.code).toBe("OUTPUT_KIND_UNSUPPORTED");
    expect(engine.get(mission.missionId)?.steps).toHaveLength(1);
    expect(engine.get(mission.missionId)?.steps[0]?.outputArtifacts).toEqual([]);
  });

  it("caps the persisted graph at thirty calls and deduplicates parent request IDs", async () => {
    const dir = directory();
    const runner = worker((request, result) => request.envelope.roleId === "A01"
      ? branch(result, Array.from({ length: 8 }, (_, index) => task("A01", "A19", `branch-${index}`, null)))
      : request.envelope.roleId === "A19"
        ? branch(result, Array.from({ length: 3 }, (_, index) => task("A19", "A23", `leaf-${index}`, null)))
        : result);
    const { engine } = setup(dir, runner, { collectEvidence: recordedFixtureEvidence(dir) });
    const mission = create(engine); await engine.run(mission.missionId);
    expect(engine.get(mission.missionId)?.steps).toHaveLength(30);
    expect(engine.get(mission.missionId)?.blocked.map((b) => b.code)).toEqual(["MISSION_RUN_LIMIT", "MISSION_RUN_LIMIT", "MISSION_RUN_LIMIT"]);
    const duplicate = setup(undefined, worker((_request, result) => branch(result, [task("A01", "A19"), task("A01", "A19")])));
    const another = create(duplicate.engine); await duplicate.engine.run(another.missionId);
    expect(duplicate.engine.get(another.missionId)?.blocked[0]?.code).toBe("DUPLICATE_REQUEST");
    expect(duplicate.engine.get(another.missionId)?.steps).toHaveLength(2);
  });

  it("journals owner acceptance, continues only bounded reasoning and never reruns acknowledged authors", async () => {
    const dir = directory();
    const runner = worker((request, result) => {
      const reported = { ...result, executionMode: "live_cli" as const, costKind: "unknown" as const, costMinor: 0 };
      return request.envelope.roleId === "A27" ? {
        ...branch(reported, [task("A27", "A29")], "escalation"), status: RoleRunStatus.AWAITING_REVIEW,
        output: { ...branch(reported, [task("A27", "A29")], "escalation").output!, status: "needs_review" },
      } : reported;
    });
    const { engine } = setup(dir, runner, { onStepCompleted: async (context) => context.envelope.roleId === "A27" ? {
      status: "awaiting_review", code: "OWNER_REVIEW_REQUIRED", records: [{ kind: "reply_draft", id: "controlled-local-record" }],
    } : {} });
    const mission = create(engine, { rootRoleId: "A27", mode: "live" }); await engine.run(mission.missionId);
    expect(consortiumOwnerReviewReady(engine.get(mission.missionId)!)).toBe(true);
    expect(runner.enqueue).toHaveBeenCalledOnce();
    expect(engine.budget()).toMatchObject({ committedMinor: 100, unknownAttempts: 1 });
    const actor = { userId: "actual-owner", username: "owner", role: "owner" };
    const credentialSentinel = "session-credential-sentinel";
    const reviewedJobIds = consortiumOwnerReviewJobIds(engine.get(mission.missionId)!);
    expect(reviewedJobIds).toEqual([mission.steps[0]!.jobId]);
    engine.acknowledge(mission.missionId, { ...actor, sessionId: credentialSentinel } as typeof actor, reviewedJobIds);
    const acknowledged = createFileConsortiumJournal<ConsortiumMission>(dir).read()[0]!;
    expect(acknowledged.ownerAcknowledgements?.[0]).toMatchObject({
      actor, jobIds: [mission.steps[0]!.jobId], scope: "LOCAL_DRAFT_REVIEW_ONLY",
    });
    const rawJournal = readFileSync(join(dir, "consortium-missions.json"), "utf8");
    expect(rawJournal.includes("sessionId")).toBe(false);
    expect(rawJournal.includes(credentialSentinel)).toBe(false);
    expect(acknowledged.status).toBe("queued");
    await engine.run(mission.missionId);
    expect(engine.get(mission.missionId)?.status).toBe("completed");
    expect(engine.get(mission.missionId)?.steps.map((s) => [s.roleId, s.attempts.length, s.depth])).toEqual([["A27", 1, 0], ["A29", 1, 1]]);
    engine.acknowledge(mission.missionId, actor, reviewedJobIds); await engine.run(mission.missionId);
    expect(engine.get(mission.missionId)?.ownerAcknowledgements).toHaveLength(1);
    expect(engine.budget()).toMatchObject({ committedMinor: 200, unknownAttempts: 2 });
    const restarted = setup(dir);
    restarted.engine.acknowledge(mission.missionId, actor, reviewedJobIds); await restarted.engine.run(mission.missionId);
    expect(restarted.runner.enqueue).not.toHaveBeenCalled();
    expect(restarted.engine.budget()).toMatchObject({ committedMinor: 200, unknownAttempts: 2 });
    expect(runner.enqueue).toHaveBeenCalledTimes(2);
  });
  it("scrubs a session ID persisted by an earlier acknowledgement record when the journal loads", () => {
    const dir = directory();
    const first = setup(dir);
    const mission = create(first.engine);
    const stored = createFileConsortiumJournal<ConsortiumMission>(dir).read();
    stored[0]!.ownerAcknowledgements = [{
      acknowledgementId: "legacy-ack", acknowledgedAtIso: new Date().toISOString(), jobIds: [mission.steps[0]!.jobId],
      scope: "LOCAL_DRAFT_REVIEW_ONLY", actor: { userId: "u", username: "owner", sessionId: "legacy-session-sentinel" } as never,
    }];
    createFileConsortiumJournal<ConsortiumMission>(dir).write(stored);
    const restarted = setup(dir);
    const raw = readFileSync(join(dir, "consortium-missions.json"), "utf8");
    expect(raw.includes("sessionId")).toBe(false);
    expect(raw.includes("legacy-session-sentinel")).toBe(false);
    expect(restarted.engine.get(mission.missionId)?.ownerAcknowledgements?.[0]?.actor).toEqual({ userId: "u", username: "owner", role: "unrecorded" });
  });

  it("gives every evidence collection a stable per-job context so same-asset missions never share state", async () => {
    const dir = directory();
    const collected: Array<{ roleId: string; objective: string; assetId: string; contextId: string }> = [];
    const runner = worker((request, result) => request.envelope.roleId === "A01" ? branch(result, [task("A01", "A19", "next", null)]) : result);
    const { engine } = setup(dir, runner, { collectEvidence: (input) => {
      collected.push({ roleId: input.roleId, objective: input.objective, assetId: input.assetId, contextId: input.contextId });
      return recordedFixtureEvidence(dir)(input);
    } });
    const first = create(engine, { objective: "First goal", idempotencyKey: "first", assetId: "shared-asset" });
    const second = create(engine, { objective: "Second goal", idempotencyKey: "second", assetId: "shared-asset" });
    await Promise.all([engine.run(first.missionId), engine.run(second.missionId)]);
    const missions = [first, second].map((m) => engine.get(m.missionId)!);
    expect(missions.every((m) => m.status === "completed" && m.steps.length === 2)).toBe(true);
    expect(collected).toHaveLength(4);
    expect(new Set(collected.map((c) => c.contextId)).size).toBe(4);
    for (const mission of missions) {
      expect(collected.filter((c) => c.objective === mission.objective).map((c) => c.contextId).sort())
        .toEqual(mission.steps.map((step) => step.jobId).sort());
    }
  });
  it("binds acceptance to the exact reviewed jobs so a replayed acceptance never approves a later child", async () => {
    const dir = directory();
    const runner = worker((request, result) => {
      const reported = { ...result, executionMode: "live_cli" as const, costKind: "unknown" as const, costMinor: 0 };
      if (request.envelope.roleId !== "A27") return reported;
      const escalated = branch(reported, [task("A27", "A28", "next", null)], "escalation");
      return { ...escalated, status: RoleRunStatus.AWAITING_REVIEW, output: { ...escalated.output!, status: "needs_review" } };
    });
    const { engine } = setup(dir, runner, { collectEvidence: recordedFixtureEvidence(dir), onStepCompleted: async (context) => ["A27", "A28"].includes(context.envelope.roleId) ? {
      status: "awaiting_review", code: "OWNER_REVIEW_REQUIRED", records: [{ kind: "reply_draft", id: `local-${context.envelope.roleId}` }],
    } : {} });
    const actor = { userId: "owner-id", username: "owner", role: "administrator" };
    const mission = create(engine, { rootRoleId: "A27", mode: "live" }); await engine.run(mission.missionId);
    const firstJobIds = consortiumOwnerReviewJobIds(engine.get(mission.missionId)!);
    expect(firstJobIds).toEqual([mission.steps[0]!.jobId]);
    expect(() => engine.acknowledge(mission.missionId, actor, [])).toThrow("1–30 unique");
    expect(() => engine.acknowledge(mission.missionId, actor, [firstJobIds[0]!, firstJobIds[0]!])).toThrow("1–30 unique");
    expect(() => engine.acknowledge(mission.missionId, actor, ["not-a-job-id"])).toThrow("1–30 unique");
    expect(() => engine.acknowledge(mission.missionId, actor, ["00000000-0000-4000-8000-000000000000"])).toThrow("read the current drafts");
    engine.acknowledge(mission.missionId, actor, firstJobIds); await engine.run(mission.missionId);
    const reviewed = engine.get(mission.missionId)!;
    const child = reviewed.steps.find((step) => step.roleId === "A28")!;
    expect(reviewed.status).toBe("awaiting_review");
    expect(child.status).toBe("awaiting_review");
    expect(consortiumOwnerReviewJobIds(reviewed)).toEqual([child.jobId]);
    const calls = vi.mocked(runner.enqueue).mock.calls.length;
    const replayed = engine.acknowledge(mission.missionId, actor, firstJobIds);
    expect(replayed.status).toBe("awaiting_review");
    expect(replayed.ownerAcknowledgements).toHaveLength(1);
    expect(replayed.steps.find((step) => step.jobId === child.jobId)).toMatchObject({ status: "awaiting_review" });
    expect(replayed.steps.find((step) => step.jobId === child.jobId)?.ownerAcknowledgementId).toBeUndefined();
    expect(consortiumOwnerReviewJobIds(replayed)).toEqual([child.jobId]);
    await engine.run(mission.missionId);
    expect(engine.get(mission.missionId)?.status).toBe("awaiting_review");
    expect(vi.mocked(runner.enqueue).mock.calls.length).toBe(calls);
    let rejected: unknown;
    try { engine.acknowledge(mission.missionId, actor, [...firstJobIds, child.jobId]); } catch (error) { rejected = error; }
    expect(rejected).toMatchObject({ code: "OWNER_REVIEW_CHANGED", statusCode: 409 });
    expect(engine.get(mission.missionId)?.ownerAcknowledgements).toHaveLength(1);
    engine.acknowledge(mission.missionId, actor, [child.jobId]);
    expect(engine.get(mission.missionId)?.ownerAcknowledgements?.map((entry) => entry.jobIds)).toEqual([firstJobIds, [child.jobId]]);
    await engine.run(mission.missionId);
    expect(engine.get(mission.missionId)?.status).toBe("completed");
    expect(engine.acknowledge(mission.missionId, actor, [child.jobId]).ownerAcknowledgements).toHaveLength(2);
    expect(engine.acknowledge(mission.missionId, actor, firstJobIds).ownerAcknowledgements).toHaveLength(2);
    expect(vi.mocked(runner.enqueue).mock.calls.length).toBe(calls);
  });
});
