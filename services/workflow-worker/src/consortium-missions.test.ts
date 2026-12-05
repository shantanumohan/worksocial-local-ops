import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClaudeRunner, type RoleJobRequest, type RoleJobResult } from "@worksocial/claude-runner";
import { createFileArtifactStore, createFileConsortiumJournal } from "@worksocial/persistence";
import { RoleRunStatus, type AgentRoleId, type TypedTaskRequest } from "@worksocial/domain";
import { createConsortiumMissionEngine, type ConsortiumMission } from "./consortium-missions.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function directory() { const dir = mkdtempSync(join(tmpdir(), "consortium-journal-")); dirs.push(dir); return dir; }
function task(fromRoleId: AgentRoleId, toRoleId: AgentRoleId, id = "child", artifactId = "child-evidence"): TypedTaskRequest {
  return { requestId: id, fromRoleId, toRoleId, objective: `Do ${toRoleId}`, parentDepth: 0, inputArtifactIds: [artifactId] };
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
function branch(result: RoleJobResult, tasks: TypedTaskRequest[], kind = "probe_result"): RoleJobResult {
  return { ...result, output: { ...result.output!, taskRequests: tasks, deliverables: [
    { artifactId: "child-evidence", kind, title: "Actual persisted evidence", content: "Source content, not merely an output ID" },
  ] } };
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
      if (request.envelope.roleId === "A01") return branch(result, [task("A01", "A19")]);
      childStarted();
      return new Promise<RoleJobResult>(() => {});
    });
    const original = setup(dir, runner);
    const mission = create(original.engine);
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
    const runner = worker((request, result) => {
      const role = request.envelope.roleId;
      return role === "A01" ? branch(result, [task("A01", "A19")])
        : role === "A19" ? branch(result, [task("A19", "A23")], "adapter_health")
        : branch(result, [task("A23", "A24")], "defect_ticket");
    });
    const { engine } = setup(undefined, runner);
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
    const cycle = setup(undefined, worker((request, result) => request.envelope.roleId === "A01"
      ? branch(result, [task("A01", "A19")]) : branch(result, [task("A19", "A01")], "owner_goal")));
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
});
