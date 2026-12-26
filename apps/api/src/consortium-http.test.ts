import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalRole, RoleRunStatus } from "@worksocial/domain";
import { createApiRuntime, handleApiRequest, type ApiRuntime } from "./auth-http.js";

const dirs: string[] = [];
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
async function withApi(run: (base: string, runtime: ApiRuntime, dir: string, headers: Record<string, string>) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "consortium-http-")); dirs.push(dir);
  const runtime = createApiRuntime({ stateDir: dir, apiPort: 0, consolePort: 8788, ownerPassword: "test-password", evaluationStoreMode: "file" });
  const server = createServer((req, res) => { void handleApiRequest(runtime, req, res); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing address");
  const base = `http://127.0.0.1:${address.port}`;
  runtime.apiOrigin = base; runtime.consoleOrigin = base;
  const login = await fetch(`${base}/auth/login`, { method: "POST", headers: { origin: base, "content-type": "application/json" },
    body: JSON.stringify({ username: "owner", password: "test-password" }) });
  const body = await login.json() as { csrfToken: string };
  const headers = { origin: base, "content-type": "application/json", "x-csrf-token": body.csrfToken, cookie: login.headers.get("set-cookie")!.split(";")[0]! };
  try { await run(base, runtime, dir, headers); }
  finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}
const input = { objective: "Make a grounded content plan", evidenceText: "Actual owner notes — 未確認", mode: "fixture", idempotencyKey: "http-create" };
const post = (base: string, path: string, headers: Record<string, string>, body: unknown = {}) =>
  fetch(`${base}${path}`, { method: "POST", headers, body: JSON.stringify(body) });

describe("consortium mission HTTP", () => {
  it("requires session, CSRF, same origin and an authorized owner role", async () => {
    await withApi(async (base, runtime, _dir, headers) => {
      expect((await fetch(`${base}/consortium/missions`)).status).toBe(401);
      const noCsrf = { ...headers }; delete (noCsrf as Record<string, string>)["x-csrf-token"];
      expect((await post(base, "/consortium/missions", noCsrf, input)).status).toBe(401);
      expect((await post(base, "/consortium/missions/00000000-0000-0000-0000-000000000000/acknowledge", noCsrf)).status).toBe(401);
      expect((await post(base, "/consortium/missions", { ...headers, origin: "https://untrusted.example" }, input)).status).toBe(401);
      runtime.store.update((state) => ({ ...state,
        users: state.users.map((user) => ({ ...user, role: LocalRole.OPERATOR })),
        sessions: state.sessions.map((session) => ({ ...session, role: LocalRole.OPERATOR })),
      }));
      expect((await post(base, "/consortium/missions", headers, input)).status).toBe(403);
      expect((await post(base, "/consortium/missions/00000000-0000-0000-0000-000000000000/acknowledge", headers)).status).toBe(403);
      expect(runtime.consortium.list()).toHaveLength(0);
    });
  });

  it("returns 202 promptly after persistence, before the provider finishes, and coalesces creates", async () => {
    await withApi(async (base, runtime, dir, headers) => {
      vi.spyOn(runtime.consortiumRunner, "enqueue").mockImplementation(() => new Promise(() => {}));
      const response = await post(base, "/consortium/missions", headers, input);
      expect(response.status).toBe(202);
      const body = await response.json() as { mission: { missionId: string; status: string; execution: string; restartSafe: boolean } };
      expect(body.mission).toMatchObject({ status: "queued", execution: "FILE_JOURNAL", restartSafe: true });
      const stored = JSON.parse(readFileSync(join(dir, "consortium-missions.json"), "utf8")) as { missions: Array<{ missionId: string }> };
      expect(stored.missions[0]?.missionId).toBe(body.mission.missionId);
      const duplicate = await post(base, "/consortium/missions", headers, input);
      expect((await duplicate.json() as { mission: { missionId: string } }).mission.missionId).toBe(body.mission.missionId);
      expect((await post(base, "/consortium/missions", headers, { ...input, objective: "Changed" })).status).toBe(409);
      expect((await post(base, "/consortium/missions", headers, { ...input, assetId: "another-target" })).status).toBe(409);
      const cancel = await post(base, `/consortium/missions/${body.mission.missionId}/cancel`, headers);
      expect((await cancel.json() as { mission: { status: string } }).mission.status).toBe("cancelled");
      expect((await fetch(`${base}/consortium/missions/${body.mission.missionId}`, { headers })).status).toBe(200);
    });
  });

  it("validates input bounds and opaque IDs without filesystem path resolution", async () => {
    await withApi(async (base, runtime, _dir, headers) => {
      for (const invalid of [null, [], { ...input, objective: "" }, { ...input, objective: "a".repeat(4001) },
        { ...input, evidenceText: "😀".repeat(16001) }, { ...input, mode: "auto" }, { ...input, rootRoleId: "A31" },
        { ...input, assetId: "a".repeat(201) }, { ...input, idempotencyKey: "" }]) {
        expect((await post(base, "/consortium/missions", headers, invalid)).status).toBe(400);
      }
      expect((await fetch(`${base}/consortium/missions/not-an-id`, { headers })).status).toBe(404);
      expect((await fetch(`${base}/consortium/missions/00000000-0000-0000-0000-000000000000`, { headers })).status).toBe(404);
      expect(runtime.consortium.list()).toHaveLength(0);
    });
  });

  it("reports configured live runtime honestly and preserves the legacy fixture runner", async () => {
    await withApi(async (base, runtime, _dir, headers) => {
      expect(runtime.runner).not.toBe(runtime.consortiumRunner);
      vi.spyOn(runtime.consortiumRunner, "getExecutionStatus").mockResolvedValue({
        configured: true, transport: "anthropic_http", reason: "Credentials configured; not access verified",
      });
      const response = await fetch(`${base}/consortium/missions`, { headers });
      const body = await response.json() as { missions: unknown[]; runtime: { liveAvailable: boolean; transport: string; reason: string; budget: { limitMinor: number } } };
      expect(body.missions).toEqual([]);
      expect(body.runtime).toMatchObject({ liveAvailable: true, transport: "anthropic_http", budget: { limitMinor: 1000 } });
      expect(body.runtime.reason).toContain("does not mean provider access verified");
    });
  });

  it("routes a fixture author through independently journaled review without pretending approval", async () => {
    await withApi(async (base, runtime, _dir, headers) => {
      const response = await post(base, "/consortium/missions", headers, { ...input, rootRoleId: "A13" });
      const body = await response.json() as { mission: { missionId: string } };
      await runtime.consortium.run(body.mission.missionId);
      const mission = runtime.consortium.get(body.mission.missionId)!;
      expect(mission.status).toBe("awaiting_review");
      expect(mission.steps.map((step) => step.roleId)).toEqual(["A13", "A25"]);
      expect(mission.steps[0]?.hookResult?.code).toBe("REVIEW_DECISION_MISSING");
      expect(mission.steps.every((step) => step.result?.executionMode === "fixture")).toBe(true);
      expect(runtime.content.listArticles()).toHaveLength(0);
      const deniedPath = `/consortium/missions/${body.mission.missionId}/acknowledge`;
      expect((await post(base, deniedPath, headers)).status).toBe(400);
      const pending = await (await fetch(`${base}/consortium/missions/${body.mission.missionId}`, { headers })).json() as { mission: { ownerReviewReady: boolean; ownerReviewJobIds: string[] } };
      expect(pending.mission).toMatchObject({ ownerReviewReady: false, ownerReviewJobIds: [] });
      const denied = await post(base, deniedPath, headers, { jobIds: [mission.steps[0]!.jobId] });
      expect(denied.status).toBe(409);
      expect((await denied.json() as { error: string }).error).toBe("OWNER_REVIEW_NOT_READY");
      const resumed = await post(base, `/consortium/missions/${body.mission.missionId}/resume`, headers);
      expect((await resumed.json() as { mission: { status: string } }).mission.status).toBe("awaiting_review");
    });
  });

  it.each(["A13", "A27", "A01"] as const)("saves actual reviewed %s draft bytes and exposes only mission-scoped immutable content", async (rootRoleId) => {
    await withApi(async (base, runtime, dir, headers) => {
      const writerRole = rootRoleId === "A01" ? "A13" : rootRoleId;
      const inbound = runtime.inbox.ingestInbound({
        providerThreadId: "owner-real-inquiry", customerDisplayName: "Owner entered lead",
        body: "Can a person confirm room availability?", channel: "email", fixtureOnly: false, nowIso: new Date().toISOString(),
      });
      const original = runtime.consortiumRunner.enqueue.bind(runtime.consortiumRunner);
      vi.spyOn(runtime.consortiumRunner, "enqueue").mockImplementation(async (request) => {
        const result = await original({ ...request, forceFixture: true, requireLive: false });
        const context = request.reviewContext;
        return { ...result, status: RoleRunStatus.SUCCEEDED, output: {
          ...result.output!, status: "ok", taskRequests: [], proposedEffects: [],
          ...(request.envelope.roleId === "A01" ? {
            taskRequests: [{ requestId: "delegate-writer", fromRoleId: "A01", toRoleId: "A13",
              objective: "MODEL DELEGATED WORDING", inputArtifactIds: [], parentDepth: 0 }],
            deliverables: [],
          } : { deliverables: [{
            artifactId: "controlled-test-output", kind: context ? "review_verdict" : writerRole === "A13" ? "article_draft" : "reply_proposal",
            title: "Controlled test draft, not a live model result",
            content: context ? JSON.stringify({ ...context, approved: true, reason: "Explicit controlled test decision only" })
              : "Exact owner-visible draft <script>not executable</script>\nNo booking claim.",
          }] }),
        } };
      });
      const response = await post(base, "/consortium/missions", headers, {
        ...input, rootRoleId, assetId: rootRoleId === "A27" ? inbound.conversation.conversationId : "owner-content-target",
      });
      const id = (await response.json() as { mission: { missionId: string } }).mission.missionId;
      await runtime.consortium.run(id);
      const result = await fetch(`${base}/consortium/missions/${id}`, { headers });
      const view = await result.json() as { mission: {
        status: string; siteId: string; assetId: string; ownerReviewReady: boolean; ownerReviewJobIds: string[]; records: Array<{ kind: string; id: string }>;
        deliverables: Array<{ artifactId: string; revision: string; roleId: string }>;
        steps: Array<Record<string, unknown>>;
      } };
      expect(view.mission.status).toBe("awaiting_review");
      expect(view.mission.siteId).toBe("worksocial");
      expect(view.mission.assetId).toBe(rootRoleId === "A27" ? inbound.conversation.conversationId : "owner-content-target");
      expect(view.mission.ownerReviewReady).toBe(true);
      const awaitingJobIds = runtime.consortium.get(id)!.steps.filter((step) => step.status === "awaiting_review").map((step) => step.jobId);
      expect(awaitingJobIds.length).toBeGreaterThan(0);
      expect(view.mission.ownerReviewJobIds).toEqual(awaitingJobIds);
      expect(view.mission.records).toHaveLength(1);
      expect(view.mission.records[0]?.kind).toBe(writerRole === "A13" ? "article_draft" : "reply_draft");
      expect(view.mission.steps[0]).not.toHaveProperty("inputPackage");
      expect(view.mission.steps[0]).not.toHaveProperty("result");
      const artifact = view.mission.deliverables.find((item) => item.roleId === writerRole)!;
      const path = `/consortium/missions/${id}/artifacts/${artifact.artifactId}?revision=${artifact.revision}`;
      const content = await fetch(`${base}${path}`, { headers });
      expect(content.status).toBe(200);
      const saved = await content.json() as { artifact: { content: string; trustLabel: string; reviewStatus: string } };
      expect(saved.artifact).toMatchObject({ trustLabel: "untrusted_source", reviewStatus: "owner_review_required" });
      expect(saved.artifact.content).toContain("<script>not executable</script>");
      expect((await fetch(`${base}${path}`)).status).toBe(401);
      expect((await fetch(`${base}${path.replace(`revision=${artifact.revision}`, "revision=wrong")}`, { headers })).status).toBe(404);
      expect((await fetch(`${base}${path.replace(id, "00000000-0000-0000-0000-000000000000")}`, { headers })).status).toBe(404);
      if (writerRole === "A13") {
        expect(runtime.content.listArticles()[0]?.body).toBe(saved.artifact.content);
        expect(runtime.content.listArticles()[0]?.status).toBe("draft");
        expect(runtime.content.listReceipts()).toEqual([]);
        if (rootRoleId === "A01") {
          const source = runtime.consortium.get(id)!.steps.find((step) => step.roleId === "A13")!.inputPackage!.entries[0]!;
          expect(source.content).toContain(input.evidenceText);
          expect(JSON.parse(source.content!)).toMatchObject({
            ownerProvidedObjective: input.objective, ownerProvidedEvidenceText: input.evidenceText,
            delegatedObjective: "MODEL DELEGATED WORDING",
          });
          expect(source.trustLabel).toBe("untrusted_source");
        }
      } else {
        expect(runtime.inboxStore.read().drafts[0]?.body).toContain(saved.artifact.content);
        expect(runtime.inbox.listMessages().filter((message) => message.direction === "outbound")).toEqual([]);
        expect(runtime.inboxStore.read().sendOutcomes).toEqual([]);
      }
      const callCount = vi.mocked(runtime.consortiumRunner.enqueue).mock.calls.length;
      const ackPath = `/consortium/missions/${id}/acknowledge`;
      const malformed = [{}, { jobIds: [] }, { jobIds: "not-an-array" }, { jobIds: ["not-a-uuid"] },
        { jobIds: [awaitingJobIds[0], awaitingJobIds[0]] },
        { jobIds: Array.from({ length: 31 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`) }];
      for (const body of malformed) {
        const rejected = await post(base, ackPath, headers, body);
        expect(rejected.status).toBe(400);
        expect((await rejected.json() as { error: string }).error).toBe("INVALID_ACKNOWLEDGEMENT");
      }
      const notJson = await fetch(`${base}${ackPath}`, { method: "POST", headers, body: "{" });
      expect(notJson.status).toBe(400);
      expect((await notJson.json() as { error: string }).error).toBe("INVALID_JSON");
      const changed = await post(base, ackPath, headers, { jobIds: ["00000000-0000-4000-8000-000000000000"] });
      expect(changed.status).toBe(409);
      expect((await changed.json() as { error: string }).error).toBe("OWNER_REVIEW_CHANGED");
      expect(runtime.consortium.get(id)?.ownerAcknowledgements ?? []).toHaveLength(0);
      const ack = await post(base, ackPath, headers, {
        jobIds: view.mission.ownerReviewJobIds, actor: { username: "forged-owner", userId: "forged-id" },
      });
      expect(ack.status).toBe(200);
      await runtime.consortium.run(id);
      expect(runtime.consortium.get(id)?.status).toBe("completed");
      const acknowledgements = runtime.consortium.get(id)?.ownerAcknowledgements;
      expect(acknowledgements).toHaveLength(1);
      expect(acknowledgements?.[0]?.actor.username).toBe("owner");
      expect(acknowledgements?.[0]?.actor.userId).not.toBe("forged-id");
      expect(acknowledgements?.[0]?.scope).toBe("LOCAL_DRAFT_REVIEW_ONLY");
      expect(acknowledgements?.[0]?.actor.role).toBe(LocalRole.ADMINISTRATOR);
      expect(acknowledgements?.[0]?.actor).not.toHaveProperty("sessionId");
      const rawJournal = readFileSync(join(dir, "consortium-missions.json"), "utf8");
      const sessionCredential = decodeURIComponent(headers.cookie!.split("=")[1]!);
      expect(rawJournal.includes("sessionId")).toBe(false);
      expect(rawJournal.includes(sessionCredential)).toBe(false);
      expect(rawJournal.includes(headers["x-csrf-token"]!)).toBe(false);
      const ackView = await ack.json() as { mission: { ownerAcknowledgements: Array<{ actor: Record<string, unknown> }> } };
      expect(Object.keys(ackView.mission.ownerAcknowledgements[0]!.actor).sort()).toEqual(["userId", "username"]);
      const repeated = await post(base, ackPath, headers, { jobIds: view.mission.ownerReviewJobIds });
      expect(repeated.status).toBe(200);
      expect(vi.mocked(runtime.consortiumRunner.enqueue)).toHaveBeenCalledTimes(callCount);
      expect(runtime.consortium.get(id)?.ownerAcknowledgements).toHaveLength(1);
      expect(runtime.content.listArticles().every((article) => article.status === "draft")).toBe(true);
      expect(runtime.content.listReceipts()).toEqual([]);
      expect(runtime.inbox.listMessages().filter((message) => message.direction === "outbound")).toEqual([]);
    });
  });

  it("keeps legacy role routes fixture-only when global fixture is off and a model key is configured", async () => {
    vi.stubEnv("WORKSOCIAL_CLAUDE_FIXTURE", "0");
    vi.stubEnv("WORKSOCIAL_MODEL_TRANSPORT", "anthropic_http");
    vi.stubEnv("WORKSOCIAL_ANTHROPIC_MODEL", "claude-sonnet-4-5");
    vi.stubEnv("ANTHROPIC_API_KEY", "fake-key-for-regression-only");
    const realFetch = globalThis.fetch;
    const external: string[] = [];
    vi.stubGlobal("fetch", (target: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const address = typeof target === "string" ? target : target instanceof URL ? target.href : target.url;
      if (new URL(address).hostname === "127.0.0.1") return realFetch(target, init);
      external.push(new URL(address).hostname);
      return Promise.reject(new Error("external model call blocked by regression test"));
    });
    await withApi(async (base, runtime, _dir, headers) => {
      expect(await runtime.runner.getExecutionStatus()).toMatchObject({ transport: "fixture", configured: false });
      expect(await runtime.consortiumRunner.getExecutionStatus()).toMatchObject({ transport: "anthropic_http", configured: true });
      const role = await post(base, "/roles/run", headers, { roleId: "A01" });
      expect(role.status).toBe(200);
      const roleBody = await role.json() as { run: { executionMode: string }; delegation: { runs: Array<{ executionMode: string }> } };
      expect(roleBody.run.executionMode).toBe("fixture");
      expect(roleBody.delegation.runs.every((run) => run.executionMode === "fixture")).toBe(true);
      const evaluation = await post(base, "/roles/evaluate-fixture", headers);
      expect(evaluation.status).toBe(200);
      expect(runtime.runner.getBudgetAccount().reservedMinor).toBe(0);
      expect(external).toEqual([]);
    });
  });

  it("rejects unconfigured live creates before reservations and preserves duplicate request identity", async () => {
    await withApi(async (base, runtime, _dir, headers) => {
      vi.spyOn(runtime.consortiumRunner, "getExecutionStatus").mockResolvedValue({ transport: "anthropic_http", configured: false, reason: "Credentials missing" });
      const enqueue = vi.spyOn(runtime.consortiumRunner, "enqueue");
      expect((await post(base, "/consortium/missions", headers, { ...input, mode: "live" })).status).toBe(503);
      expect(runtime.consortium.budget().committedMinor).toBe(0);
      expect(runtime.consortium.list()).toHaveLength(0);
      const existing = runtime.consortium.create({ ...input, mode: "live" });
      const duplicate = await post(base, "/consortium/missions", headers, { ...input, mode: "live" });
      expect(duplicate.status).toBe(202);
      expect((await duplicate.json() as { mission: { missionId: string } }).mission.missionId).toBe(existing.missionId);
      expect((await post(base, "/consortium/missions", headers, { ...input, mode: "live", objective: "Changed body" })).status).toBe(409);
      expect((await post(base, `/consortium/missions/${existing.missionId}/resume`, headers)).status).toBe(503);
      expect(enqueue).not.toHaveBeenCalled();
    });
  });

  it("cancellation during A25 stops local record materialization after the provider returns", async () => {
    await withApi(async (base, runtime, _dir, headers) => {
      let release!: () => void;
      let announce!: () => void;
      const started = new Promise<void>((resolve) => { announce = resolve; });
      const wait = new Promise<void>((resolve) => { release = resolve; });
      const original = runtime.consortiumRunner.enqueue.bind(runtime.consortiumRunner);
      vi.spyOn(runtime.consortiumRunner, "enqueue").mockImplementation(async (request) => {
        const result = await original({ ...request, forceFixture: true, requireLive: false });
        if (request.reviewContext) { announce(); await wait; }
        return { ...result, status: RoleRunStatus.SUCCEEDED, output: {
          ...result.output!, status: "ok", taskRequests: [], proposedEffects: [],
          deliverables: [{ artifactId: "cancel-test-output", kind: request.reviewContext ? "review_verdict" : "article_draft",
            title: "Controlled cancellation test", content: request.reviewContext
              ? JSON.stringify({ ...request.reviewContext, approved: true, reason: "Controlled test verdict" }) : "Draft must not become an article after cancellation" }],
        } };
      });
      const response = await post(base, "/consortium/missions", headers, { ...input, rootRoleId: "A13" });
      const id = (await response.json() as { mission: { missionId: string } }).mission.missionId;
      const running = runtime.consortium.run(id);
      await started;
      expect((await post(base, `/consortium/missions/${id}/cancel`, headers)).status).toBe(200);
      release(); await running;
      expect(runtime.consortium.get(id)?.status).toBe("cancelled");
      expect(runtime.content.listArticles()).toEqual([]);
    });
  });
});
