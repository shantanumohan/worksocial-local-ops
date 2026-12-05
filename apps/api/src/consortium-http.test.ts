import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalRole } from "@worksocial/domain";
import { createApiRuntime, handleApiRequest, type ApiRuntime } from "./auth-http.js";

const dirs: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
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
      expect((await post(base, "/consortium/missions", { ...headers, origin: "https://untrusted.example" }, input)).status).toBe(401);
      runtime.store.update((state) => ({ ...state,
        users: state.users.map((user) => ({ ...user, role: LocalRole.OPERATOR })),
        sessions: state.sessions.map((session) => ({ ...session, role: LocalRole.OPERATOR })),
      }));
      expect((await post(base, "/consortium/missions", headers, input)).status).toBe(403);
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
      const resumed = await post(base, `/consortium/missions/${body.mission.missionId}/resume`, headers);
      expect((await resumed.json() as { mission: { status: string } }).mission.status).toBe("awaiting_review");
    });
  });
});
