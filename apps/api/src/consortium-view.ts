import type { ConsortiumMission, ConsortiumStep } from "@worksocial/workflow-worker";
import { consortiumOwnerReviewJobIds, consortiumOwnerReviewReady } from "@worksocial/workflow-worker";
import type { StoredArtifactRevision } from "@worksocial/persistence";

function reviewStatus(step: ConsortiumStep): string {
  if (step.ownerAcknowledgementId) return "owner_acknowledged";
  if (step.hookResult?.code === "REVIEW_REJECTED") return "rejected";
  if (step.hookResult?.code === "OWNER_REVIEW_REQUIRED") return "owner_review_required";
  return "not_approved";
}
function metadata(step: ConsortiumStep, artifact: StoredArtifactRevision) {
  return {
    artifactId: artifact.artifactId, revision: artifact.revision, roleId: step.roleId,
    kind: artifact.kind, title: artifact.metadata.title ?? artifact.kind,
    byteLength: artifact.byteLength, reviewStatus: reviewStatus(step),
  };
}
export function consortiumMissionView(mission: ConsortiumMission) {
  const { siteId, assetId } = mission.steps[0]!.envelope;
  return {
    missionId: mission.missionId, objective: mission.objective, mode: mission.mode, status: mission.status, siteId, assetId,
    createdAtIso: mission.createdAtIso, updatedAtIso: mission.updatedAtIso,
    execution: mission.execution, restartSafe: mission.restartSafe, requiresAttention: mission.requiresAttention,
    ownerReviewReady: consortiumOwnerReviewReady(mission), ownerReviewJobIds: consortiumOwnerReviewJobIds(mission),
    ownerAcknowledgements: (mission.ownerAcknowledgements ?? []).map(({ actor, ...acknowledgement }) => ({
      ...acknowledgement, actor: { userId: actor.userId, username: actor.username },
    })),
    ...(mission.error ? { error: mission.error } : {}),
    blocked: mission.blocked,
    deliverables: mission.steps.flatMap((step) => step.outputArtifacts.map((artifact) => metadata(step, artifact))),
    records: mission.steps.flatMap((step) => step.hookResult?.records ?? []),
    steps: mission.steps.map((step) => ({
      jobId: step.jobId, roleId: step.roleId, parentJobId: step.parentJobId, depth: step.depth,
      status: step.status, summary: step.summary, objective: step.envelope.expectedOutcome,
      attempts: step.attempts.map(({ attemptId, status, startedAtIso, finishedAtIso, costMinor, costKind, reservedMinor }) => ({
        attemptId, status, startedAtIso, finishedAtIso, costMinor, costKind, reservedMinor,
      })),
      deliverables: step.outputArtifacts.map((artifact) => metadata(step, artifact)),
      records: step.hookResult?.records ?? [],
    })),
  };
}

export function consortiumArtifactView(mission: ConsortiumMission, artifactId: string, revision?: string) {
  for (const step of mission.steps) {
    const artifact = step.outputArtifacts.find((item) => item.artifactId === artifactId &&
      (!revision || item.revision === revision) && item.metadata.missionId === mission.missionId);
    if (artifact) return { ...metadata(step, artifact), content: artifact.content, trustLabel: artifact.trustLabel, checksum: artifact.checksum };
  }
  return undefined;
}
