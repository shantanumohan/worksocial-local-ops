import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LocalRole } from "@worksocial/domain";
import { createFileInboxStore, hashPassword } from "@worksocial/persistence";
import { createApiRuntime, handleApiRequest } from "./auth-http.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const payload = {
  idempotencyKey: "owner-message-1",
  customerDisplayName: "Owner-entered customer",
  customerEmail: "customer@example.test",
  body: "Actual owner-entered question: café meeting room?\nPlease confirm availability.",
  channel: "email",
};

async function withServer(
  stateDir: string,
  run: (context: {
    runtime: ReturnType<typeof createApiRuntime>;
    base: string;
    headers: Record<string, string>;
    post: (body: unknown, headers?: Record<string, string>) => Promise<Response>;
  }) => Promise<void>,
) {
  const runtime = createApiRuntime({
    stateDir, apiPort: 0, consolePort: 8788, ownerPassword: "test-password", evaluationStoreMode: "file",
  });
  const server = createServer((req, res) => { void handleApiRequest(runtime, req, res); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing server address");
  const base = `http://127.0.0.1:${address.port}`;
  runtime.apiOrigin = base;
  runtime.consoleOrigin = base;
  const login = await fetch(`${base}/auth/login`, {
    method: "POST", headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ username: "owner", password: "test-password" }),
  });
  const { csrfToken } = await login.json() as { csrfToken: string };
  const headers = {
    "content-type": "application/json", origin: base,
    cookie: login.headers.get("set-cookie")!.split(";")[0], "x-csrf-token": csrfToken,
  };
  try {
    await run({
      runtime, base, headers,
      post: (body, customHeaders = headers) => fetch(`${base}/inbox/manual-entry`, {
        method: "POST", headers: customHeaders, body: JSON.stringify(body),
      }),
    });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

function stateDir() {
  const dir = mkdtempSync(join(tmpdir(), "manual-inbox-http-"));
  dirs.push(dir);
  return dir;
}

describe("authenticated manual inbox entry", () => {
  it("persists exact real manual input without pretending provider sync, sends, CRM, webhooks, or authority", async () => {
    const dir = stateDir();
    await withServer(dir, async ({ post, runtime }) => {
      const policiesBefore = runtime.store.read().standingPolicies;
      const grantsBefore = runtime.store.read().capabilityGrants;
      const response = await post(payload);
      expect(response.status).toBe(200);
      const result = await response.json() as {
        source: string; externalEffects: string; duplicate: boolean;
        conversation: { conversationId: string; providerThreadId: string; fixtureOnly: boolean };
        message: { messageId: string; body: string; fixtureOnly: boolean; providerMessageId: string };
      };
      expect(result).toMatchObject({ source: "manual_entry", externalEffects: "NONE", duplicate: false });
      expect(result.conversation).toMatchObject({ providerThreadId: "manual:owner-message-1", fixtureOnly: false });
      expect(result.message).toMatchObject({
        body: payload.body, providerMessageId: "manual:owner-message-1", fixtureOnly: false,
      });
      const persisted = createFileInboxStore(dir).read();
      expect(persisted.conversations).toHaveLength(1);
      expect(persisted.messages).toHaveLength(1);
      expect(persisted.messages[0].direction).toBe("inbound");
      expect(persisted.leads).toEqual([]);
      expect(persisted.webhookEvents).toEqual([]);
      expect(persisted.sendOutcomes).toEqual([]);
      expect(persisted.drafts).toEqual([]);
      expect(runtime.store.read().standingPolicies).toEqual(policiesBefore);
      expect(runtime.store.read().capabilityGrants).toEqual(grantsBefore);
    });
  });

  it("returns the same IDs across server restart and after human takeover", async () => {
    const dir = stateDir();
    let ids: { conversationId: string; messageId: string };
    await withServer(dir, async ({ post, runtime }) => {
      const response = await post(payload);
      const result = await response.json() as { conversation: { conversationId: string }; message: { messageId: string } };
      ids = { conversationId: result.conversation.conversationId, messageId: result.message.messageId };
      runtime.inbox.takeOver({ conversationId: ids.conversationId, actorUserId: "owner" });
    });
    await withServer(dir, async ({ post }) => {
      const response = await post(payload);
      expect(response.status).toBe(200);
      const result = await response.json() as {
        conversation: { conversationId: string; humanOwned: boolean }; message: { messageId: string }; duplicate: boolean;
      };
      expect(result.duplicate).toBe(true);
      expect(result.conversation.conversationId).toBe(ids.conversationId);
      expect(result.message.messageId).toBe(ids.messageId);
      expect(result.conversation.humanOwned).toBe(true);
      expect(createFileInboxStore(dir).read().messages).toHaveLength(1);
    });
  });

  it("rejects conflicting reuse of body, name, email, or channel without mutating the original", async () => {
    const dir = stateDir();
    await withServer(dir, async ({ post }) => {
      expect((await post(payload)).status).toBe(200);
      for (const change of [
        { body: "Changed message" }, { customerDisplayName: "Other customer" },
        { customerEmail: "other@example.test" }, { channel: "sms" },
      ]) {
        const response = await post({ ...payload, ...change });
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ error: "IDEMPOTENCY_CONFLICT" });
      }
      expect(createFileInboxStore(dir).read().messages[0].body).toBe(payload.body);
      expect(createFileInboxStore(dir).read().messages).toHaveLength(1);
    });
  });

  it("requires login and valid CSRF before any write", async () => {
    const dir = stateDir();
    await withServer(dir, async ({ post, base, headers }) => {
      expect((await post(payload, { "content-type": "application/json", origin: base })).status).toBe(401);
      const withoutCsrf = { ...headers };
      delete (withoutCsrf as Record<string, string>)["x-csrf-token"];
      expect((await post(payload, withoutCsrf)).status).toBe(401);
      expect((await post(payload, { ...headers, "x-csrf-token": "wrong" })).status).toBe(401);
      expect(createFileInboxStore(dir).read().messages).toEqual([]);
    });
  });

  it("blocks an authenticated operator", async () => {
    const dir = stateDir();
    await withServer(dir, async ({ runtime, base, post }) => {
      runtime.store.update((state) => ({
        ...state, users: [...state.users, {
          userId: "operator", username: "operator", role: LocalRole.OPERATOR,
          passwordVerifier: hashPassword("test-operator-password"), createdAtIso: new Date().toISOString(), disabled: false,
        }],
      }));
      const login = await fetch(`${base}/auth/login`, {
        method: "POST", headers: { "content-type": "application/json", origin: base },
        body: JSON.stringify({ username: "operator", password: "test-operator-password" }),
      });
      const { csrfToken } = await login.json() as { csrfToken: string };
      const response = await post(payload, {
        "content-type": "application/json", origin: base,
        cookie: login.headers.get("set-cookie")!.split(";")[0], "x-csrf-token": csrfToken,
      });
      expect(response.status).toBe(403);
      expect(createFileInboxStore(dir).read().messages).toEqual([]);
    });
  });

  it("rejects malformed JSON, non-object schemas, unsupported fields and bounded invalid input", async () => {
    const dir = stateDir();
    await withServer(dir, async ({ post, base, headers }) => {
      const malformed = await fetch(`${base}/inbox/manual-entry`, { method: "POST", headers, body: "{" });
      expect(malformed.status).toBe(400);
      expect(await malformed.json()).toMatchObject({ error: "INVALID_JSON" });
      for (const body of [
        null, [], "text", {}, { ...payload, idempotencyKey: "" }, { ...payload, idempotencyKey: "k".repeat(201) },
        { ...payload, idempotencyKey: "spaces not tokens" }, { ...payload, customerDisplayName: " " },
        { ...payload, customerDisplayName: "n".repeat(201) }, { ...payload, body: " " },
        { ...payload, body: "é".repeat(32_769) }, { ...payload, customerEmail: "not-an-email" },
        { ...payload, customerEmail: null }, { ...payload, channel: "fixture" },
        { ...payload, fixtureOnly: true }, { ...payload, channel: 123 },
      ]) expect((await post(body)).status).toBe(400);
      expect(createFileInboxStore(dir).read().messages).toEqual([]);
    });
  });

  it("accepts each supported channel and the exact 64 KiB UTF-8 boundary", async () => {
    await withServer(stateDir(), async ({ post }) => {
      for (const channel of ["email", "web_chat", "sms", "whatsapp"]) {
        const response = await post({ ...payload, idempotencyKey: `key-${channel}`, channel });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ conversation: { channel }, source: "manual_entry" });
      }
      const { channel: _channel, customerEmail: _email, ...required } = payload;
      const response = await post({ ...required, idempotencyKey: "boundary", body: "é".repeat(32_768) });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ conversation: { channel: "web_chat", customerEmail: null } });
    });
  });
});
