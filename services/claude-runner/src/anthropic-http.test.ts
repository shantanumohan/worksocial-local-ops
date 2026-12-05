import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  compileInputPackage, getAgentRoleContract, sha256HexUtf8,
  validateRoleStructuredOutput,
} from "@worksocial/domain";
import type { JobEnvelope } from "@worksocial/contracts";
import { createClaudeRunner } from "./runner.js";
import { invokeAnthropicHttp } from "./anthropic-http.js";

const envelope = (roleId = "A13"): JobEnvelope => ({
  jobId: randomUUID(), roleId, workflowId: "http-unit", siteId: "test",
  assetId: "page", trigger: "draft_content", policyVersion: "test",
  inputArtifactIds: ["brief"], capabilityGrantId: "grant", sourceRevision: "r1",
  maxAttempts: 1, deadlineSeconds: 30, idempotencyKey: randomUUID(),
  expectedOutcome: "Write the actual landing page draft",
});
const output = (env: JobEnvelope) => ({
  roleId: env.roleId, jobId: env.jobId, status: "ok", summary: "Draft ready",
  artifactIds: ["brief"],
  deliverables: [{ artifactId: "draft", kind: "content_draft", title: "Landing page", content: "Full draft content" }],
  proposedEffects: [], taskRequests: [], modelConfidence: 0.9,
});
const response = (text: string) => new Response(JSON.stringify({
  type: "message", stop_reason: "end_turn",
  content: [{ type: "text", text }], usage: { input_tokens: 50, output_tokens: 20 },
}));
const runner = () => createClaudeRunner({ workspaceRoot: process.cwd() });
const adapterRequest = () => ({
  modelId: "claude-sonnet-4-5", prompt: "unit test", timeoutMs: 1000, maxOutputBytes: 1000,
});

describe("opt-in Anthropic Messages HTTP transport (mocked, no spend)", () => {
  beforeEach(() => {
    vi.stubEnv("WORKSOCIAL_MODEL_TRANSPORT", "anthropic_http");
    vi.stubEnv("WORKSOCIAL_ANTHROPIC_MODEL", "claude-sonnet-4-5");
    vi.stubEnv("WORKSOCIAL_CLAUDE_FIXTURE", "0");
    vi.stubEnv("ANTHROPIC_API_KEY", "unit-test-only");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("returns live_api drafts without CLI, tools, or invented actual spend; holds unknown usage", async () => {
    const env = envelope();
    const fetchMock = vi.fn().mockResolvedValue(response(JSON.stringify({
      ...output(env), total_cost_usd: 99,
    })));
    vi.stubGlobal("fetch", fetchMock);
    const r = runner();
    expect(await r.getExecutionStatus()).toMatchObject({ transport: "anthropic_http", configured: true });
    expect((await r.getExecutionStatus()).reason).toContain("not verified");
    const result = await r.enqueue({ envelope: env, requireLive: true });
    expect(result.status).toBe("succeeded");
    expect(result.executionMode).toBe("live_api");
    expect(result.output?.deliverables?.[0]?.content).toBe("Full draft content");
    expect(result.costKind).toBe("unknown");
    expect(result.outcome.costKind).toBe("unknown");
    expect(result.costMinor).toBe(0);
    expect(r.getBudgetAccount().heldMinor).toBe(100);
    expect(r.getBudgetAccount().settledMinor).toBe(0);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    const body = JSON.parse(init.body);
    expect(body.tools).toBeUndefined();
    expect(body.model).toBe("claude-sonnet-4-5");
    expect(init.redirect).toBe("error");
  });

  it("supports serial runner concurrency and supplies authoritative target input/output kinds", async () => {
    const env = envelope("A01");
    const fetchMock = vi.fn().mockResolvedValue(response(JSON.stringify(output(env))));
    vi.stubGlobal("fetch", fetchMock);
    const r = createClaudeRunner({ workspaceRoot: process.cwd(), concurrency: 1 });
    expect((await r.enqueue({ envelope: env, requireLive: true })).status).toBe("succeeded");
    const prompt = JSON.parse(JSON.parse(fetchMock.mock.calls[0]![1].body).messages[0].content);
    expect(prompt.delegationDirectory).toHaveLength(30);
    expect(prompt.delegationDirectory.find((role: { roleId: string }) => role.roleId === "A12"))
      .toMatchObject({ inputKinds: ["opportunity_brief", "commercial_priority"], outputKinds: ["editorial_plan", "content_brief"] });
    expect(prompt.delegationInstruction).toContain("Never relabel owner_goal");
    expect(prompt.delegationInstruction).toContain("request that input honestly");
  });

  it("includes full role contract, objective, actual compiled evidence and exact review binding", async () => {
    const env = envelope("A25");
    const nowIso = new Date().toISOString();
    const compiled = compileInputPackage({
      packageId: "pkg", roleId: "A25", capabilityGrantId: "grant", sourceRevision: "r1",
      nowIso, requireEvidenceCitations: false,
      artifacts: [{
        artifactId: "brief", revision: "r1", checksum: sha256HexUtf8("Exact proposal bytes"),
        trustLabel: "untrusted_source", byteLength: 20, capturedAtIso: nowIso,
        maxAgeSeconds: 0, allowedGrantIds: ["grant"], kind: "effect_proposal", content: "Exact proposal bytes",
      }],
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const reviewContext = {
      bindingId: "binding", proposalId: "proposal", proposalArtifactId: "draft",
      proposalRevision: "r7", proposalChecksum: "exact-checksum",
      evidencePackageDigest: "exact-digest", authorRoleId: "A13",
    };
    const fetchMock = vi.fn().mockResolvedValue(response(JSON.stringify(output(env))));
    vi.stubGlobal("fetch", fetchMock);
    await runner().enqueue({ envelope: env, requireLive: true, reviewContext, compiledPackage: compiled.package });
    const prompt = JSON.parse(JSON.parse(fetchMock.mock.calls[0]![1].body).messages[0].content);
    expect(prompt.contract).toEqual(getAgentRoleContract("A25"));
    expect(prompt.outputShape.deliverables[0].kind).toBe("review_verdict");
    expect(prompt.deliverableConstraints.allowedKinds).toEqual(["review_verdict"]);
    expect(prompt.envelope.expectedOutcome).toBe(env.expectedOutcome);
    expect(prompt.inputPackage).toEqual(compiled.package);
    expect(prompt.reviewContext).toEqual(reviewContext);
    expect(prompt.proposalConstraints.instruction).toContain("proposedEffects: []");
    expect(prompt.proposalConstraints.delegationRoleIds).toContain("A25");
    expect(prompt.instruction).toContain("review_verdict");
    expect(prompt.instruction).toContain("Do not infer approval from status or summary");
    expect(JSON.parse(prompt.reviewVerdictShape.content)).toMatchObject({ ...reviewContext, approved: false });
  });

  it.each(["{not-json", JSON.stringify({ ...output(envelope()), roleId: "A01" })])(
    "fails closed on malformed or identity-mismatched model JSON", async (text) => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(text)));
      const r = runner();
      const result = await r.enqueue({ envelope: envelope(), requireLive: true });
      expect(result.status).toBe("failed");
      expect(result.output).toBeNull();
      expect(result.executionMode).toBe("live_api");
      expect(r.getBudgetAccount().heldMinor).toBe(100);
    },
  );

  it("redacts provider error bodies and retains unknown spend", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("sensitive provider detail", { status: 401 })));
    const r = runner();
    const result = await r.enqueue({ envelope: envelope(), requireLive: true });
    expect(result.status).toBe("failed");
    expect(result.summary).toContain("401");
    expect(JSON.stringify(result)).not.toContain("sensitive provider detail");
    expect(r.getBudgetAccount().heldMinor).toBe(100);
  });

  it.each(["ANTHROPIC_API_KEY", "WORKSOCIAL_ANTHROPIC_MODEL"])("refuses missing %s without fallback or reservation hold", async (key) => {
    vi.stubEnv(key, "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const r = runner();
    expect((await r.getExecutionStatus()).configured).toBe(false);
    const result = await r.enqueue({ envelope: envelope(), requireLive: true });
    expect(result.status).toBe("failed");
    expect(result.executionMode).toBe("live_api");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(r.getBudgetAccount().heldMinor).toBe(0);
  });

  it("does not replace invalid model configuration", async () => {
    vi.stubEnv("WORKSOCIAL_ANTHROPIC_MODEL", "fake-model; execute");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await runner().getExecutionStatus()).configured).toBe(false);
    expect((await runner().enqueue({ envelope: envelope() })).status).toBe("failed");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("aborts an HTTP request on timeout", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn((_url, init) => new Promise((_resolve, reject) => {
      signal = init.signal;
      signal!.addEventListener("abort", () => reject(new Error("redacted")), { once: true });
    })));
    const pending = invokeAnthropicHttp({ ...adapterRequest(), timeoutMs: 10 });
    await vi.advanceTimersByTimeAsync(11);
    expect(await pending).toMatchObject({ ok: false, code: "TIMEOUT", dispatched: true });
    expect(signal?.aborted).toBe(true);
  });

  it("cancels in-flight requests and never dispatches already-cancelled requests", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new Error("redacted")), { once: true });
    }));
    vi.stubGlobal("fetch", fetchMock);
    const pending = invokeAnthropicHttp({ ...adapterRequest(), signal: controller.signal });
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, code: "CANCELLED", dispatched: true });
    expect(await invokeAnthropicHttp({ ...adapterRequest(), signal: controller.signal }))
      .toMatchObject({ ok: false, code: "CANCELLED", dispatched: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("honors forced fixtures and refuses requireLive conflict without a paid call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const r = runner();
    expect((await r.enqueue({ envelope: envelope(), forceFixture: true })).executionMode).toBe("fixture");
    expect((await r.enqueue({ envelope: envelope(), forceFixture: true, requireLive: true })).status).toBe("failed");
    vi.stubEnv("WORKSOCIAL_CLAUDE_FIXTURE", "1");
    expect((await runner().enqueue({ envelope: envelope() })).executionMode).toBe("fixture");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects unsupported transport without CLI or fixture fallback", async () => {
    vi.stubEnv("WORKSOCIAL_MODEL_TRANSPORT", "typo");
    vi.stubGlobal("fetch", vi.fn());
    const r = runner();
    expect((await r.getExecutionStatus()).configured).toBe(false);
    expect((await r.enqueue({ envelope: envelope(), requireLive: true })).status).toBe("failed");
  });

  it("bounds decoded UTF-8 output and wire envelope and rejects non-text/truncated responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response("🔥".repeat(30))));
    expect(await invokeAnthropicHttp({ ...adapterRequest(), maxOutputBytes: 100 }))
      .toMatchObject({ ok: false, code: "OUTPUT_TOO_LARGE" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x".repeat(18000))));
    expect(await invokeAnthropicHttp({ ...adapterRequest(), maxOutputBytes: 100 }))
      .toMatchObject({ ok: false, code: "OUTPUT_TOO_LARGE" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      type: "message", stop_reason: "tool_use", content: [{ type: "tool_use", name: "bash" }],
    }))));
    expect(await invokeAnthropicHttp(adapterRequest())).toMatchObject({ ok: false, code: "HTTP_FAILED" });
  });

  it("retains independent effect and delegation gates", async () => {
    const env = envelope();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(JSON.stringify({
      ...output(env),
      proposedEffects: [{
        proposalId: "forbidden", authorRoleId: "A13", actionClass: "credential_access",
        operation: "credential_access", assetId: "page", channelId: "none",
        payloadDigest: "digest", evidenceArtifactIds: [],
      }],
      taskRequests: [{ requestId: "recursive", fromRoleId: "A13", toRoleId: "A13", objective: "recurse", inputArtifactIds: [], parentDepth: 0 }],
    }))));
    const result = await runner().enqueue({ envelope: env, requireLive: true });
    expect(result.status).toBe("denied");
    expect(result.deniedEffects).toHaveLength(1);
    expect(result.deniedDelegations).toHaveLength(1);
    expect(result.permissionBypassUsed).toBe(false);
  });

  it("validates deliverables, defaults absent to [], and bounds total output by role contract", () => {
    const base = output(envelope());
    const { deliverables: _omitted, ...without } = base;
    const valid = validateRoleStructuredOutput(without);
    expect(valid.ok && valid.output.deliverables).toEqual([]);
    for (const deliverables of [{}, [null], [{ ...base.deliverables[0], content: "" }], [...base.deliverables, ...base.deliverables]]) {
      expect(validateRoleStructuredOutput({ ...base, deliverables }).ok).toBe(false);
    }
    expect(validateRoleStructuredOutput({
      ...base, deliverables: [{ ...base.deliverables[0], content: "x".repeat(260000) }],
    }).ok).toBe(false);
  });
});
