import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { JobEnvelope } from "@worksocial/contracts";
import { createClaudeRunner, type RoleJobResult } from "@worksocial/claude-runner";
import { RoleRunStatus, type AgentRoleId, type TypedTaskRequest } from "@worksocial/domain";
import { createMissionEnqueueService } from "./mission-enqueue.js";
import { dispatchRoleTasks } from "./role-dispatch.js";

function envelope(): JobEnvelope {
  return {
    jobId: randomUUID(),
    workflowId: "consortium-test",
    roleId: "A01",
    siteId: "worksocial",
    assetId: "pilot-page",
    trigger: "owner_goal",
    policyVersion: "test",
    inputArtifactIds: ["evidence-1"],
    capabilityGrantId: "fixture-grant",
    sourceRevision: "revision-1",
    maxAttempts: 1,
    deadlineSeconds: 60,
    idempotencyKey: randomUUID(),
    expectedOutcome: "Make a plan",
  };
}

function task(fromRoleId: AgentRoleId, toRoleId: AgentRoleId, requestId = "next"): TypedTaskRequest {
  return {
    requestId,
    fromRoleId,
    toRoleId,
    objective: `Complete the ${toRoleId} work`,
    inputArtifactIds: ["evidence-1"],
    parentDepth: 0,
  };
}

function runner() {
  return createClaudeRunner({ workspaceRoot: process.cwd(), forceFixture: true });
}

function successful(run: RoleJobResult, tasks: TypedTaskRequest[]): RoleJobResult {
  return {
    ...run,
    status: RoleRunStatus.SUCCEEDED,
    output: { ...run.output!, status: "ok", proposedEffects: [], taskRequests: tasks },
  };
}

describe("local consortium role dispatch", () => {
  it("executes A01 → A12, preserves scope and stops at independent review", async () => {
    const worker = runner();
    const spy = vi.spyOn(worker, "enqueue");
    const root = envelope();
    const service = createMissionEnqueueService({ runner: worker });
    const mission = await service.enqueue({ envelope: root });
    const dispatch = mission.delegation!;
    expect(dispatch.runs.map(({ run }) => run.roleId)).toEqual(["A01", "A12"]);
    expect(dispatch.status).toBe("awaiting_review");
    expect(dispatch.execution).toBe("IN_PROCESS");
    expect(dispatch.restartSafe).toBe(false);
    expect(dispatch.blocked).toEqual([]);
    const child = dispatch.runs[1]!;
    expect(child.parentJobId).toBe(root.jobId);
    expect(child.depth).toBe(1);
    expect(child.envelope).toMatchObject({
      siteId: root.siteId,
      assetId: root.assetId,
      workflowId: root.workflowId,
      capabilityGrantId: root.capabilityGrantId,
      policyVersion: root.policyVersion,
      sourceRevision: root.sourceRevision,
      trigger: root.trigger,
      inputArtifactIds: root.inputArtifactIds,
      maxAttempts: 1,
      deadlineSeconds: 60,
      expectedOutcome: "fixture follow-up for A01",
    });
    expect(spy.mock.calls[1]![0]).toMatchObject({ forceFixture: true, requireLive: false });
    expect(worker.queue.pendingCount).toBe(0);
    expect(worker.queue.activeCount).toBe(0);
  });

  it("coalesces the same root and child on repeated in-process enqueue", async () => {
    const service = createMissionEnqueueService({ runner: runner() });
    const root = envelope();
    const first = await service.enqueue({ envelope: root });
    const second = await service.enqueue({ envelope: root });
    expect(second.delegation!.runs.map(({ run }) => run.runId))
      .toEqual(first.delegation!.runs.map(({ run }) => run.runId));
    expect(second.delegation!.runs.every(({ run }) => run.idempotentReplay)).toBe(true);
  });

  it("caps child deadlines and attempts at the specialist contract", async () => {
    const worker = runner();
    const root = { ...envelope(), deadlineSeconds: 1_000, maxAttempts: 5 };
    const run = await worker.enqueue({ envelope: root });
    const result = await dispatchRoleTasks({ runner: worker, envelope: root, run });
    expect(result.runs[1]!.envelope).toMatchObject({
      deadlineSeconds: 180,
      maxAttempts: 2,
    });
  });

  it("requires live children for a live parent and rejects a fixture substitute", async () => {
    const worker = runner();
    const root = envelope();
    const baseline = await worker.enqueue({ envelope: root });
    const run = { ...baseline, executionMode: "live_cli" as const };
    const spy = vi.spyOn(worker, "enqueue").mockImplementation(async (request) =>
      successful({
        ...baseline,
        roleId: request.envelope.roleId as AgentRoleId,
        jobId: request.envelope.jobId,
        output: {
          ...baseline.output!,
          roleId: request.envelope.roleId as AgentRoleId,
          jobId: request.envelope.jobId,
        },
      }, []));
    const result = await dispatchRoleTasks({ runner: worker, envelope: root, run });
    expect(spy.mock.calls[0]![0]).toMatchObject({ requireLive: true, forceFixture: false });
    expect(result.status).toBe("blocked");
    expect(result.blocked[0]!.code).toBe("EXECUTION_MODE_MISMATCH");
  });

  it("caps total role runs even when every branch is within its own fanout", async () => {
    const worker = runner();
    const root = envelope();
    const run = successful(await worker.enqueue({ envelope: root }),
      Array.from({ length: 8 }, (_, i) => task("A01", "A19", `branch-${i}`)));
    const original = worker.enqueue.bind(worker);
    vi.spyOn(worker, "enqueue").mockImplementation(async (request) =>
      successful(await original(request),
        request.envelope.roleId === "A19"
          ? Array.from({ length: 3 }, (_, i) => task("A19", "A23", `leaf-${i}`))
          : []));
    const result = await dispatchRoleTasks({ runner: worker, envelope: root, run });
    expect(result.runs).toHaveLength(30);
    expect(result.blocked.map((b) => b.code)).toEqual([
      "MISSION_RUN_LIMIT", "MISSION_RUN_LIMIT", "MISSION_RUN_LIMIT",
    ]);
  });

  it.each([
    RoleRunStatus.FAILED,
    RoleRunStatus.DENIED,
    RoleRunStatus.TIMED_OUT,
    RoleRunStatus.BUDGET_EXHAUSTED,
  ])("does not dispatch from a %s parent", async (status) => {
    const worker = runner();
    const root = envelope();
    const run = { ...await worker.enqueue({ envelope: root }), status };
    const spy = vi.spyOn(worker, "enqueue");
    const result = await dispatchRoleTasks({ runner: worker, envelope: root, run });
    expect(result.status).toBe("failed");
    expect(result.runs).toHaveLength(1);
    expect(spy).not.toHaveBeenCalled();
  });

  it("runs denial probes before any child dispatch", async () => {
    const worker = runner();
    const spy = vi.spyOn(worker, "enqueue");
    const service = createMissionEnqueueService({ runner: worker });
    const result = await service.enqueue({
      envelope: envelope(),
      attemptUnauthorizedEffect: true,
    });
    expect(result.run!.status).toBe("denied");
    expect(result.delegation!.runs).toHaveLength(1);
    expect(spy).toHaveBeenCalledOnce();
  });

  it("blocks recursion denials even when the runner reports success", async () => {
    const worker = runner();
    const service = createMissionEnqueueService({ runner: worker });
    const result = await service.enqueue({
      envelope: envelope(),
      attemptUncontrolledRecursion: true,
    });
    expect(result.delegation!.status).toBe("blocked");
    expect(result.delegation!.runs).toHaveLength(1);
  });

  it("rejects a forged task issuer", async () => {
    const worker = runner();
    const root = envelope();
    const run = successful(await worker.enqueue({ envelope: root }), [task("A19", "A12")]);
    const spy = vi.spyOn(worker, "enqueue");
    const result = await dispatchRoleTasks({ runner: worker, envelope: root, run });
    expect(result.blocked[0]!.code).toBe("FROM_ROLE_MISMATCH");
    expect(spy).not.toHaveBeenCalled();
  });

  it("refuses evidence outside the parent's supplied inputs, even if claimed as output", async () => {
    const worker = runner();
    const root = envelope();
    const run = successful(await worker.enqueue({ envelope: root }), [{
      ...task("A01", "A12"),
      inputArtifactIds: ["another-workspace-evidence"],
    }]);
    run.output!.artifactIds.push("another-workspace-evidence");
    const result = await dispatchRoleTasks({ runner: worker, envelope: root, run });
    expect(result.status).toBe("blocked");
    expect(result.blocked[0]!.code).toBe("EVIDENCE_OUT_OF_SCOPE");
    expect(result.runs).toHaveLength(1);
  });

  it("rejects duplicate requests and enforces the role fanout bound", async () => {
    const worker = runner();
    const root = envelope();
    const tasks = Array.from({ length: 9 }, (_, i) => task("A01", "A03", `task-${i}`));
    const run = successful(await worker.enqueue({ envelope: root }), [...tasks, tasks[0]!]);
    const result = await dispatchRoleTasks({ runner: worker, envelope: root, run });
    expect(result.runs).toHaveLength(9);
    expect(result.blocked.map((b) => b.code)).toEqual(["FANOUT_EXCEEDED", "DUPLICATE_REQUEST"]);
  });

  it("rejects delegation back to an ancestor", async () => {
    const worker = runner();
    const root = envelope();
    const run = successful(await worker.enqueue({ envelope: root }), [task("A01", "A19")]);
    const original = worker.enqueue.bind(worker);
    vi.spyOn(worker, "enqueue").mockImplementation(async (request) =>
      successful(await original(request), [task("A19", "A01")]));
    const result = await dispatchRoleTasks({ runner: worker, envelope: root, run });
    expect(result.runs.map((r) => r.run.roleId)).toEqual(["A01", "A19"]);
    expect(result.blocked[0]!.code).toBe("DELEGATION_CYCLE");
  });

  it("computes actual depth rather than trusting the agent's claimed depth", async () => {
    const worker = runner();
    const root = envelope();
    const run = successful(await worker.enqueue({ envelope: root }), [task("A01", "A19")]);
    const original = worker.enqueue.bind(worker);
    vi.spyOn(worker, "enqueue").mockImplementation(async (request) => {
      const roleId = request.envelope.roleId as AgentRoleId;
      return successful(await original(request), [
        task(roleId, roleId === "A19" ? "A23" : "A24"),
      ]);
    });
    const result = await dispatchRoleTasks({ runner: worker, envelope: root, run });
    expect(result.runs.map((r) => r.depth)).toEqual([0, 1, 2]);
    expect(result.blocked[0]!.code).toBe("UNCONTROLLED_RECURSION");
  });

  it("reports a child failure without calling the mission completed", async () => {
    const worker = runner();
    const root = envelope();
    const run = await worker.enqueue({ envelope: root });
    const original = worker.enqueue.bind(worker);
    vi.spyOn(worker, "enqueue").mockImplementation(async (request) => ({
      ...await original(request),
      status: RoleRunStatus.BUDGET_EXHAUSTED,
    }));
    const result = await dispatchRoleTasks({ runner: worker, envelope: root, run });
    expect(result.status).toBe("failed");
    expect(result.runs).toHaveLength(2);
  });

  it("records a runner exception without executing its descendants", async () => {
    const worker = runner();
    const root = envelope();
    const run = await worker.enqueue({ envelope: root });
    vi.spyOn(worker, "enqueue").mockRejectedValue(new Error("runner unavailable"));
    const result = await dispatchRoleTasks({ runner: worker, envelope: root, run });
    expect(result.status).toBe("blocked");
    expect(result.blocked[0]!.code).toBe("RUNNER_ERROR");
    expect(result.runs).toHaveLength(1);
  });
});
