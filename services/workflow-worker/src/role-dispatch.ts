import { createHash } from "node:crypto";
import type { JobEnvelope } from "@worksocial/contracts";
import type { ClaudeRunner, RoleJobResult } from "@worksocial/claude-runner";
import {
  RoleRunStatus,
  getAgentRoleContract,
  isAgentRoleId,
  validateRoleStructuredOutput,
  validateTypedDelegation,
} from "@worksocial/domain";

export type DispatchedRoleRun = {
  envelope: JobEnvelope;
  parentJobId: string | null;
  depth: number;
  run: RoleJobResult;
};

export type RoleDispatchResult = {
  execution: "IN_PROCESS";
  restartSafe: false;
  status: "completed" | "awaiting_review" | "blocked" | "failed";
  runs: DispatchedRoleRun[];
  blocked: Array<{
    parentJobId: string;
    requestId: string | null;
    code: string;
    reason: string;
  }>;
};

function childJobId(parentJobId: string, requestId: string): string {
  const bytes = createHash("sha256")
    .update(JSON.stringify([parentJobId, requestId]))
    .digest();
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function dispatchRoleTasks(input: {
  runner: ClaudeRunner;
  envelope: JobEnvelope;
  run: RoleJobResult;
  priority?: number;
}): Promise<RoleDispatchResult> {
  const result: RoleDispatchResult = {
    execution: "IN_PROCESS",
    restartSafe: false,
    status: "completed",
    runs: [{
      envelope: input.envelope,
      parentJobId: null,
      depth: 0,
      run: input.run,
    }],
    blocked: [],
  };
  const ancestors = new Map<string, string[]>([
    [input.envelope.jobId, [input.envelope.roleId]],
  ]);

  for (let index = 0; index < result.runs.length; index += 1) {
    const parent = result.runs[index]!;
    const { run, envelope, depth } = parent;
    const block = (requestId: string | null, code: string, reason: string) => {
      result.blocked.push({ parentJobId: envelope.jobId, requestId, code, reason });
    };
    if (run.executionMode !== input.run.executionMode) {
      block(null, "EXECUTION_MODE_MISMATCH", "Child execution mode must match the root mission");
      continue;
    }
    if (run.status === RoleRunStatus.AWAITING_REVIEW) continue;
    if (run.status !== RoleRunStatus.SUCCEEDED) continue;
    if (
      run.roleId !== envelope.roleId ||
      run.jobId !== envelope.jobId ||
      run.deniedEffects.length > 0 ||
      run.deniedDelegations.length > 0
    ) {
      block(null, "PARENT_NOT_TRUSTED", "Parent identity or policy checks failed");
      continue;
    }
    if (!isAgentRoleId(envelope.roleId)) {
      block(null, "ROLE_UNKNOWN", "Parent role is not registered");
      continue;
    }
    const validated = validateRoleStructuredOutput(run.output, {
      expectedRoleId: envelope.roleId,
      expectedJobId: envelope.jobId,
    });
    if (!validated.ok) {
      block(null, validated.code, validated.reason);
      continue;
    }
    const output = validated.output;
    if (output.status !== "ok" || output.proposedEffects.length > 0) {
      block(null, "PARENT_NOT_READY", "Parent requires review or failed its task");
      continue;
    }
    const lineage = ancestors.get(envelope.jobId)!;
    const evidence = new Set(envelope.inputArtifactIds);
    const seenRequests = new Set<string>();
    let fanout = 0;
    for (const emitted of output.taskRequests) {
      const task = { ...emitted, parentDepth: depth };
      if (seenRequests.has(task.requestId)) {
        block(task.requestId, "DUPLICATE_REQUEST", "Request IDs must be unique within a parent run");
        continue;
      }
      seenRequests.add(task.requestId);
      const decision = validateTypedDelegation(task, { currentFanout: fanout });
      if (!decision.ok) {
        block(task.requestId, decision.code, decision.reason);
        continue;
      }
      if (lineage.includes(task.toRoleId)) {
        block(task.requestId, "DELEGATION_CYCLE", "A task cannot delegate back to an ancestor role");
        continue;
      }
      if (task.inputArtifactIds.some((id) => !evidence.has(id))) {
        block(task.requestId, "EVIDENCE_OUT_OF_SCOPE", "Child inputs must belong to the parent's supplied evidence; model-claimed outputs are not resolved artifacts");
        continue;
      }
      if (result.runs.length >= 30) {
        block(task.requestId, "MISSION_RUN_LIMIT", "A local mission is limited to 30 role runs");
        continue;
      }
      fanout += 1;
      const limits = getAgentRoleContract(task.toRoleId).resourceLimits;
      const child: JobEnvelope = {
        ...envelope,
        jobId: childJobId(envelope.jobId, task.requestId),
        roleId: task.toRoleId,
        inputArtifactIds: [...task.inputArtifactIds],
        maxAttempts: Math.min(envelope.maxAttempts, limits.maxAttempts),
        deadlineSeconds: Math.min(envelope.deadlineSeconds, limits.maxDeadlineSeconds),
        idempotencyKey: JSON.stringify([envelope.idempotencyKey, task.requestId]),
        expectedOutcome: task.objective,
      };
      try {
        const childRun = await input.runner.enqueue({
          envelope: child,
          forceFixture: run.executionMode === "fixture",
          requireLive: run.executionMode === "live_cli",
          ...(input.priority === undefined ? {} : { priority: input.priority }),
        });
        result.runs.push({
          envelope: child,
          parentJobId: envelope.jobId,
          depth: decision.nextDepth,
          run: childRun,
        });
        ancestors.set(child.jobId, [...lineage, task.toRoleId]);
      } catch {
        block(task.requestId, "RUNNER_ERROR", "Child runner failed before returning a result");
      }
    }
  }

  if (result.runs.some(({ run }) =>
    run.status !== RoleRunStatus.SUCCEEDED &&
    run.status !== RoleRunStatus.AWAITING_REVIEW)) {
    result.status = "failed";
  } else if (result.blocked.length > 0) {
    result.status = "blocked";
  } else if (result.runs.some(({ run }) => run.status === RoleRunStatus.AWAITING_REVIEW)) {
    result.status = "awaiting_review";
  }
  return result;
}
