import { createContext, runInContext } from "node:vm";
import { once } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { consortiumPage, missionsPage } from "../src/owner-pages.js";
import { loginPage, rolesPage } from "../src/pages.js";
import { startConsoleServer } from "../src/server.js";

class Element {
  tagName: string;
  children: Element[] = [];
  attributes: Record<string, string> = {};
  dataset: Record<string, string> = {};
  value = "";
  textContent = "";
  disabled = false;
  hidden = false;
  checked = false;
  id = "";
  href = "";
  className = "";
  onclick?: () => unknown;
  onsubmit?: (event: { preventDefault: () => void }) => unknown;
  onchange?: (event: { target: Element }) => unknown;
  onReset?: () => void;

  constructor(tagName = "div") { this.tagName = tagName; }
  appendChild(child: Element) { this.children.push(child); return child; }
  replaceChildren(...children: Element[]) { this.children = children; this.textContent = ""; }
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  reset() { this.onReset?.(); }
  set innerHTML(_value: string) { throw new Error("Unsafe HTML rendering"); }
}

function text(element: Element): string {
  return [element.textContent, ...element.children.map(text)].join(" ");
}

function descendants(element: Element): Element[] {
  return element.children.flatMap(child => [child, ...descendants(child)]);
}

const attempt = (attemptId = "attempt-1") => ({
  attemptId, status: "completed", startedAtIso: "2026-12-05T20:00:00Z",
  costMinor: 0, costKind: "fixture", reservedMinor: 0,
});

const mission = (overrides: Record<string, unknown> = {}) => ({
  missionId: "m-1",
  objective: "Prepare evidence-backed recommendations",
  status: "running",
  mode: "fixture",
  createdAtIso: "2026-12-05T20:00:00Z",
  updatedAtIso: "2026-12-05T20:00:01Z",
  steps: [
    { jobId: "j-root", roleId: "A01", parentJobId: null, depth: 0, status: "completed", summary: "Delegated", attempts: [attempt()] },
    { jobId: "j-child", roleId: "A02", parentJobId: "j-root", depth: 1, status: "running", summary: "Investigating", attempts: [attempt("attempt-2")] },
  ],
  blocked: [],
  deliverables: [],
  records: [],
  restartSafe: true,
  execution: "FILE_JOURNAL",
  requiresAttention: false,
  ownerReviewReady: false,
  ...overrides,
});

function response(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

async function settle() {
  for (let index = 0; index < 25; index++) await Promise.resolve();
}

function setup(options: {
  missions?: ReturnType<typeof mission>[];
  live?: boolean;
  hidden?: boolean;
  budget?: { limitMinor: number; committedMinor: number; availableMinor: number; unknownAttempts: number };
  conversations?: Record<string, unknown>[];
} = {}) {
  const elements = new Map<string, Element>();
  const get = (id: string) => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id)!;
  };
  get("mission-role").value = "A01";
  get("mission-mode").value = "fixture";
  get("mission-workflow").value = "custom";
  get("mission-form").onReset = () => {
    for (const id of ["mission-asset", "mission-conversation", "mission-objective", "mission-evidence"]) get(id).value = "";
    get("mission-workflow").value = "custom";
    get("mission-mode").value = "fixture";
    get("mission-role").value = "A01";
  };
  get("manual-entry-form").onReset = () => {
    for (const id of ["manual-name", "manual-email", "manual-body"]) get(id).value = "";
    get("manual-ack").checked = false;
  };
  const handlers: Record<string, () => void> = {};
  const document = {
    hidden: options.hidden ?? false,
    getElementById: get,
    createElement: (tag: string) => new Element(tag),
    addEventListener: (name: string, handler: () => void) => { handlers[name] = handler; },
  };
  const timeouts = new Map<number, () => void>();
  let timerId = 0;
  const list = options.missions ?? [];
  const runtime = { liveAvailable: options.live ?? false, reason: "Test runtime", transport: "FILE_JOURNAL", budget: options.budget };
  const fetch = vi.fn(async (url: string, _opts: Record<string, unknown>) => {
    if (url.endsWith("/auth/session")) return response({ username: "owner", role: "owner", csrfToken: "test-csrf" });
    if (url.endsWith("/inbox/conversations")) return response({ conversations: options.conversations ?? [] });
    if (url.endsWith("/consortium/missions")) return response({ missions: list, runtime });
    return response({ mission: list.find(m => url.endsWith(m.missionId)) });
  });
  const storage = new Map<string, string>();
  const location = { href: "" };
  const confirm = vi.fn(() => true);
  let uuid = 0;
  const randomUUID = vi.fn(() => "request-" + (++uuid));
  const context = createContext({
    document, location, fetch, AbortController, confirm,
    window: { location: { origin: "https://console.test" }, addEventListener: vi.fn() },
    sessionStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
    crypto: { randomUUID },
    setTimeout: (callback: () => void) => { const id = ++timerId; timeouts.set(id, callback); return id; },
    clearTimeout: (id: number) => timeouts.delete(id),
  });
  const html = consortiumPage("/bff");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];
  runInContext(script, context);
  const submit = () => get("mission-form").onsubmit!({ preventDefault() {} });
  const submitManual = () => get("manual-entry-form").onsubmit!({ preventDefault() {} });
  const click = (label: string) => {
    const button = descendants(get("mission-detail")).find(el => el.tagName === "button" && el.textContent === label);
    expect(button, `Expected ${label} control`).toBeDefined();
    return button!.onclick!();
  };
  return { get, fetch, location, confirm, randomUUID, timeouts, document, handlers, submit, submitManual, click, runtime };
}

describe("agent mission console", () => {
  it("shows configured owner guidance on login without the fixture bootstrap hint", () => {
    const html = loginPage("/bff");
    const note = html.match(/<p class="note">([\s\S]*?)<\/p>/)?.[1];
    expect(note).toBe("Sign in with your configured owner account. Local-only fixture setup is documented in the README.");
    expect(html).not.toMatch(/bootstrap/i);
    expect(html).toContain("/auth/login");
  });
  it("keeps pilot missions while adding the consortium route and navigation", async () => {
    const pilot = missionsPage("/bff");
    expect(pilot).toContain("Create pilot mission");
    expect(pilot).toContain("/owner/missions");
    expect(pilot).toContain('href="/consortium"');
    expect(rolesPage("/bff")).toContain('href="/consortium"');
    const page = consortiumPage("/bff");
    expect(page).toContain('maxlength="3900"');
    expect(page).toContain('maxlength="64000"');
    expect(page.match(/<option value="A\d\d">/g)).toHaveLength(30);
    expect(page).toContain("Content workflow");
    expect(page).toContain("Lead workflow");
    expect(page).toContain("Live mode sends your objective and selected evidence/customer text to the configured AI provider and consumes budget.");
    expect(page).toContain("It does not send messages to customers or publish content.");
    expect(page).toContain("Fixture mode does not send input to the AI provider, consume live-call budget");

    const server = startConsoleServer({ port: 0, apiOrigin: "/bff" });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address() as { port: number };
      const base = `http://127.0.0.1:${address.port}`;
      expect(await (await fetch(base + "/consortium")).text()).toContain("Launch a consortium mission");
      expect(await (await fetch(base + "/missions")).text()).toContain("Create pilot mission");
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("bootstraps cookie/CSRF authentication, fixture defaults, and honest runtime labels", async () => {
    const app = setup();
    await settle();
    expect(app.fetch.mock.calls.map(call => call[0])).toEqual(["/bff/auth/session", "/bff/consortium/missions"]);
    expect(app.fetch.mock.calls[0][1]).toMatchObject({ credentials: "include" });
    expect(app.get("mission-mode").value).toBe("fixture");
    expect(app.get("live-mode").disabled).toBe(true);
    expect(app.get("runtime-note").textContent).toContain("Live unavailable.");
    expect(app.get("budget-note").textContent).toContain("No available balance is assumed");
    expect(text(app.get("mission-list"))).toContain("No missions yet");
    expect(app.get("btn-create").disabled).toBe(false);
    expect(app.timeouts.size).toBe(0);
  });

  it("shows reported budget minor units and unknown-outcome risk without inventing currency", async () => {
    const app = setup({ budget: { limitMinor: 1000, committedMinor: 250, availableMinor: 750, unknownAttempts: 2 } });
    await settle();
    const budget = app.get("budget-note").textContent;
    expect(budget).toContain("minor units");
    expect(budget).toContain("limit 1000");
    expect(budget).toContain("Committed 250");
    expect(budget).toContain("Available 750");
    expect(budget).toContain("Unknown-outcome attempts: 2");
    expect(budget).toContain("unconfirmed cost");
    expect(budget).not.toContain("$");
  });

  it("submits chosen workflow, evidence, role, and CSRF without duplicate create on polls", async () => {
    const app = setup({ live: true });
    await settle();
    app.get("mission-workflow").value = "content";
    app.get("mission-objective").value = "  Draft a factual article  ";
    app.get("mission-evidence").value = "Verified facts";
    app.get("mission-role").value = "A03";
    app.fetch.mockResolvedValueOnce(response({ mission: mission() }, 202));
    await app.submit();
    const [url, options] = app.fetch.mock.calls[2];
    expect(url).toBe("/bff/consortium/missions");
    expect(options).toMatchObject({ method: "POST", headers: { "x-csrf-token": "test-csrf" }, credentials: "include" });
    expect(JSON.parse(options.body as string)).toEqual({
      objective: "Content workflow: Draft a factual article",
      evidenceText: "Verified facts", rootRoleId: "A03", mode: "fixture", idempotencyKey: "request-1",
    });
    expect(app.get("live-mode").disabled).toBe(false);
    expect(text(app.get("mission-list"))).toContain("FIXTURE / offline");
    expect(app.timeouts.size).toBe(1);
    await app.get("btn-refresh").onclick!();
    expect(app.fetch.mock.calls.filter(([, opts]) => opts.method === "POST")).toHaveLength(1);
  });

  it("preserves a pending submission key and payload after an uncertain network failure", async () => {
    const app = setup();
    await settle();
    app.get("mission-objective").value = "Investigate inbound leads";
    app.fetch.mockRejectedValueOnce(new Error("Connection lost"));
    await app.submit();
    expect(app.get("note").textContent).toContain("Outcome uncertain");
    expect(app.get("btn-create").textContent).toBe("Retry same request");
    expect(app.get("mission-objective").disabled).toBe(true);
    expect(app.get("btn-abandon").hidden).toBe(false);
    app.get("mission-objective").value = "Do not send this changed DOM value";
    app.fetch.mockResolvedValueOnce(response({ mission: mission({ status: "completed" }) }, 202));
    await app.submit();
    const creates = app.fetch.mock.calls.filter(([, opts]) => opts.method === "POST");
    expect(creates).toHaveLength(2);
    expect(creates[0][1].body).toBe(creates[1][1].body);
    expect(app.randomUUID).toHaveBeenCalledTimes(1);
    expect(app.get("mission-objective").disabled).toBe(false);
    expect(app.get("btn-abandon").hidden).toBe(true);
    expect(app.timeouts.size).toBe(0);
  });

  it("targets an existing lead conversation only when explicitly supplied", async () => {
    const app = setup();
    await settle();
    app.get("mission-workflow").value = "leads";
    app.get("mission-objective").value = "Prepare a follow-up recommendation";
    app.get("mission-asset").value = "  existing-conversation-1  ";
    app.fetch.mockResolvedValueOnce(response({ mission: mission({ status: "blocked" }) }, 202));
    await app.submit();
    const payload = JSON.parse(app.fetch.mock.calls.at(-1)![1].body as string);
    expect(payload.assetId).toBe("existing-conversation-1");
    expect(payload.objective).toBe("Lead workflow: Prepare a follow-up recommendation");
    expect(consortiumPage("/bff")).toContain('maxlength="200"');
    expect(consortiumPage("/bff")).toContain("does not create or fabricate inbound messages");
  });

  it("loads a safe customer/source conversation picker without auto-selecting a target", async () => {
    const app = setup({ conversations: [
      { conversationId: "conv-manual", customerDisplayName: '<img src=x onerror="x">', channel: "web_chat", fixtureOnly: false, status: "new", providerThreadId: "manual:request-1" },
      { conversationId: "conv-fixture", customerDisplayName: "Sample customer", channel: "email", fixtureOnly: true, status: "open" },
    ] });
    await settle();
    app.get("mission-workflow").value = "leads";
    app.get("mission-workflow").onchange!({ target: app.get("mission-workflow") });
    await settle();
    expect(app.fetch.mock.calls.at(-1)![0]).toBe("/bff/inbox/conversations");
    expect(app.get("lead-entry-section").hidden).toBe(false);
    expect(text(app.get("mission-conversation"))).toContain('<img src=x onerror="x">');
    expect(text(app.get("mission-conversation"))).toContain("MANUAL / local input");
    expect(text(app.get("mission-conversation"))).toContain("Sample customer · email · FIXTURE");
    expect(app.get("mission-asset").value).toBe("");
    app.get("mission-conversation").value = "conv-fixture";
    app.get("mission-conversation").onchange!({ target: app.get("mission-conversation") });
    expect(app.get("mission-asset").value).toBe("conv-fixture");
  });

  it("requires explicit actual-message input and acknowledgement before manual entry", async () => {
    const app = setup();
    await settle();
    await app.submitManual();
    expect(app.fetch).toHaveBeenCalledTimes(2);
    expect(app.get("manual-note").textContent).toContain("acknowledge");
    app.get("manual-name").value = "Actual customer";
    app.get("manual-body").value = "Can you share availability for next week?";
    await app.submitManual();
    expect(app.fetch).toHaveBeenCalledTimes(2);
    app.get("manual-ack").checked = true;
    app.get("manual-email").value = "customer@example.test";
    app.fetch.mockResolvedValueOnce(response({
      conversation: { conversationId: "conv-real", customerDisplayName: "Actual customer", channel: "web_chat", status: "open", fixtureOnly: false, providerThreadId: "manual:request-1" },
      message: { messageId: "msg-real" }, duplicate: false, source: "manual_entry", externalEffects: "NONE",
    }));
    await app.submitManual();
    const [url, options] = app.fetch.mock.calls.at(-1)!;
    expect(url).toBe("/bff/inbox/manual-entry");
    expect(options).toMatchObject({ method: "POST", headers: { "x-csrf-token": "test-csrf" }, credentials: "include" });
    expect(JSON.parse(options.body as string)).toEqual({
      idempotencyKey: "request-1", customerDisplayName: "Actual customer",
      customerEmail: "customer@example.test", body: "Can you share availability for next week?",
    });
    expect(app.get("mission-asset").value).toBe("conv-real");
    expect(app.get("mission-conversation").value).toBe("conv-real");
    expect(app.get("manual-note").textContent).toContain("No provider sync, send, or CRM action");
    expect(app.get("manual-body").value).toBe("");
    app.get("mission-workflow").value = "leads";
    app.get("mission-objective").value = "Prepare follow-up for review";
    app.fetch.mockResolvedValueOnce(response({ mission: mission({ status: "completed" }) }, 202));
    await app.submit();
    const payload = JSON.parse(app.fetch.mock.calls.at(-1)![1].body as string);
    expect(payload.assetId).toBe("conv-real");
    expect(payload.idempotencyKey).toBe("request-2");
    expect(payload.objective).toBe("Lead workflow: Prepare follow-up for review");
    expect(app.get("mission-workflow").value).toBe("custom");
    expect(app.get("mission-asset").value).toBe("");
    expect(app.get("mission-conversation").value).toBe("");
    expect(app.get("conversation-note").textContent).toContain("No conversation selected for the next mission");
    expect(app.get("manual-note").textContent).toContain("Previously saved manual entries remain in Inbox");
    expect(app.get("manual-note").textContent).not.toContain("Conversation selected for your mission");
  });

  it("keeps manual-entry retries independent and blocks mission creation until outcome resolves", async () => {
    const app = setup();
    await settle();
    app.get("manual-name").value = "Actual customer";
    app.get("manual-body").value = "Please help with an office tour";
    app.get("manual-ack").checked = true;
    app.fetch.mockRejectedValueOnce(new Error("Connection lost"));
    await app.submitManual();
    expect(app.get("manual-note").textContent).toContain("Outcome uncertain");
    expect(app.get("btn-manual").textContent).toBe("Retry same manual entry");
    expect(app.get("manual-body").disabled).toBe(true);
    expect(app.get("btn-create").disabled).toBe(true);
    app.get("mission-objective").value = "Prepare follow-up";
    await app.submit();
    expect(app.fetch.mock.calls.filter(([, opts]) => opts.method === "POST")).toHaveLength(1);
    app.get("manual-body").value = "Changed DOM value must not be resubmitted";
    app.fetch.mockResolvedValueOnce(response({
      conversation: { conversationId: "conv-recovered", customerDisplayName: "Actual customer", channel: "web_chat", status: "open", providerThreadId: "manual:request-1" },
      duplicate: true, source: "manual_entry", externalEffects: "NONE",
    }));
    await app.submitManual();
    const posts = app.fetch.mock.calls.filter(([, opts]) => opts.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[0][1].body).toBe(posts[1][1].body);
    expect(app.randomUUID).toHaveBeenCalledTimes(1);
    expect(app.get("manual-note").textContent).toContain("Recovered existing manual entry");
    expect(app.get("mission-asset").value).toBe("conv-recovered");
    expect(app.get("btn-create").disabled).toBe(false);
  });

  it("allows manual-entry correction after rejection without exposing external-send actions", async () => {
    const app = setup();
    await settle();
    app.get("manual-name").value = "Actual customer";
    app.get("manual-body").value = "An incoming request";
    app.get("manual-ack").checked = true;
    app.fetch.mockResolvedValueOnce(response({ error: "IDEMPOTENCY_CONFLICT" }, 409));
    await app.submitManual();
    expect(app.get("manual-name").disabled).toBe(false);
    expect(app.get("btn-manual-abandon").hidden).toBe(true);
    expect(app.get("manual-note").textContent).toContain("IDEMPOTENCY_CONFLICT");
    expect(app.fetch.mock.calls.some(([url]) => /send|sync|crm/.test(url))).toBe(false);
  });

  it("retains idempotency after a server failure but allows correction after validation rejection", async () => {
    const app = setup();
    await settle();
    app.get("mission-objective").value = "An objective";
    app.fetch.mockResolvedValueOnce(response({ error: "Server unavailable" }, 503));
    await app.submit();
    expect(app.get("btn-create").textContent).toBe("Retry same request");
    app.fetch.mockResolvedValueOnce(response({ reason: "Invalid objective" }, 400));
    await app.submit();
    expect(app.get("note").textContent).toContain("Invalid objective");
    expect(app.get("btn-create").textContent).toBe("Create mission");
    expect(app.get("mission-objective").disabled).toBe(false);
  });

  it("displays reported target scope safely and distinguishes absent scope from unreported scope", async () => {
    const payload = '<img src=x onerror="alert(1)">';
    const scoped = setup({ missions: [mission({ siteId: "site-123", assetId: payload })] });
    await settle();
    expect(text(scoped.get("mission-detail"))).toContain("Target site: site-123");
    expect(text(scoped.get("mission-detail"))).toContain("Target conversation / asset: " + payload);
    const empty = setup({ missions: [mission({ siteId: null, assetId: null })] });
    await settle();
    expect(text(empty.get("mission-detail"))).toContain("Target site: not supplied");
    expect(text(empty.get("mission-detail"))).toContain("Target conversation / asset: not supplied");
    const unknown = setup({ missions: [mission()] });
    await settle();
    expect(text(unknown.get("mission-detail"))).toContain("Target conversation / asset: not reported by API");
  });

  it("renders hostile objective/trace/blockers strictly as text and parent links as local anchors", async () => {
    const payload = '<img src=x onerror="alert(1)">';
    const app = setup({ missions: [mission({
      objective: payload, status: "blocked", requiresAttention: true, error: payload,
      blocked: [{ code: "REVIEW", reason: payload, parentJobId: "j-root", requestId: "r-1" }],
      steps: [
        { jobId: "j-root", roleId: "A01", parentJobId: null, depth: 0, status: "completed", attempts: [attempt()], summary: payload },
        { jobId: "j-child", roleId: "A02", parentJobId: "j-root", depth: 1, status: "blocked", attempts: [attempt(), attempt("attempt-2")], summary: payload },
      ],
    })] });
    await settle();
    expect(text(app.get("mission-detail"))).toContain(payload);
    expect(text(app.get("mission-detail"))).toContain("REVIEW");
    expect(text(app.get("mission-detail"))).toContain("FILE_JOURNAL");
    expect(text(app.get("mission-list"))).toContain("Owner attention required");
    const links = descendants(app.get("mission-detail")).filter(el => el.tagName === "a");
    expect(links.map(link => link.href)).toContain("#mission-step-0");
    expect(app.timeouts.size).toBe(0);
  });

  it("reads actual scoped artifact text with trust/review metadata and preserves it across polling", async () => {
    const metadata = { artifactId: "art/1", revision: 2, roleId: "A18", kind: "article", title: "Article draft", byteLength: 200, reviewStatus: "not_approved" };
    const app = setup({ missions: [mission({
      deliverables: [metadata], records: [{ kind: "content_article", id: "article-123" }],
    })] });
    await settle();
    const draft = '# Actual generated draft\n<script>alert("untrusted")</script>\nSpecific article paragraphs.';
    app.fetch.mockResolvedValueOnce(response({ artifact: { ...metadata, content: draft, trustLabel: "UNTRUSTED_GENERATED", checksum: "sha256:example" } }));
    await app.click("Read Article draft");
    expect(app.fetch.mock.calls.at(-1)![0]).toBe("/bff/consortium/missions/m-1/artifacts/art%2F1?revision=2");
    expect(text(app.get("mission-detail"))).toContain(draft);
    expect(text(app.get("mission-detail"))).toContain("UNTRUSTED_GENERATED");
    expect(text(app.get("mission-detail"))).toContain("not_approved");
    expect(text(app.get("mission-detail"))).toContain("sha256:example");
    expect(text(app.get("mission-detail"))).toContain("content_article: article-123");
    expect(text(app.get("mission-detail"))).toContain("does not approve, publish, send");
    expect(text(app.get("mission-detail"))).toContain("1 attempts");
    expect(text(app.get("mission-detail"))).toContain("Cost (minor units): 0");
    expect(descendants(app.get("mission-detail")).find(el => el.href === "/content")).toBeDefined();
    await app.get("btn-refresh").onclick!();
    expect(text(app.get("mission-detail"))).toContain(draft);
    expect(app.fetch.mock.calls.some(([, options]) => options.method === "POST")).toBe(false);
  });

  it("keeps scoped artifact errors visible and ignores superseded artifact reads", async () => {
    const metadata = { artifactId: "art-1", revision: 1, roleId: "A26", kind: "reply", title: "Reply draft", byteLength: 100, reviewStatus: "owner_review_required" };
    const second = { ...metadata, artifactId: "art-2", title: "Triage draft" };
    const app = setup({ missions: [mission({ status: "completed", deliverables: [metadata, second] })] });
    await settle();
    app.fetch.mockResolvedValueOnce(response({ error: "Artifact is not part of this mission" }, 404));
    await app.click("Read Reply draft");
    expect(text(app.get("mission-detail"))).toContain("Artifact is not part of this mission");
    let release!: (value: ReturnType<typeof response>) => void;
    app.fetch.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const stale = app.click("Read Reply draft");
    app.fetch.mockResolvedValueOnce(response({ artifact: { ...second, content: "Actual triage recommendations", trustLabel: "UNTRUSTED_GENERATED", checksum: "sha256:new" } }));
    await app.click("Read Triage draft");
    release(response({ artifact: { ...metadata, content: "Stale reply must not replace triage", trustLabel: "UNTRUSTED_GENERATED", checksum: "sha256:old" } }));
    await stale;
    expect(text(app.get("mission-detail"))).toContain("Actual triage recommendations");
    expect(text(app.get("mission-detail"))).not.toContain("Stale reply must not replace triage");
  });

  it("does not offer inert resume or acceptance for a review that is not ready", async () => {
    const app = setup({ missions: [mission({ status: "awaiting_review" })] });
    await settle();
    expect(text(app.get("mission-detail"))).toContain("cannot be resumed or approved here");
    expect(descendants(app.get("mission-detail")).find(el => el.href === "/review")).toBeDefined();
    expect(app.timeouts.size).toBe(0);
    const buttons = descendants(app.get("mission-detail")).filter(el => el.tagName === "button").map(el => el.textContent);
    expect(buttons).toEqual(["Cancel mission"]);
    expect(app.fetch.mock.calls.some(([, opts]) => opts.method === "POST")).toBe(false);
  });

  it("offers cancellation and corrected new mission guidance for immutable blockers", async () => {
    const app = setup({ missions: [mission({
      status: "blocked",
      blocked: [{ code: "A25_REVIEW_MISSING", reason: "Independent review required", parentJobId: "j-root", requestId: null }],
    })] });
    await settle();
    expect(text(app.get("mission-detail"))).toContain("cannot be resumed");
    expect(text(app.get("mission-detail"))).toContain("create a new mission with corrected");
    const buttons = descendants(app.get("mission-detail")).filter(el => el.tagName === "button").map(el => el.textContent);
    expect(buttons).toEqual(["Cancel mission"]);
  });

  it("only accepts reviewed local drafts when the server declares readiness and the owner confirms", async () => {
    const app = setup({ missions: [mission({ status: "awaiting_review", ownerReviewReady: true, ownerReviewJobIds: ["j-root"] })] });
    await settle();
    expect(text(app.get("mission-detail"))).toContain("Independent review has passed");
    expect(app.timeouts.size).toBe(0);
    app.confirm.mockReturnValueOnce(false);
    await app.click("Accept reviewed drafts and continue");
    expect(app.fetch).toHaveBeenCalledTimes(2);
    expect(app.confirm.mock.calls[0][0]).toContain("further live calls");
    expect(app.confirm.mock.calls[0][0]).toContain("does not authorize publication, customer contact");
    app.fetch.mockResolvedValueOnce(response({ mission: mission({ status: "completed", ownerReviewReady: false }) }));
    await app.click("Accept reviewed drafts and continue");
    const [url, options] = app.fetch.mock.calls.at(-1)!;
    expect(url).toBe("/bff/consortium/missions/m-1/acknowledge");
    expect(options).toMatchObject({ method: "POST", body: JSON.stringify({ jobIds: ["j-root"] }), headers: { "x-csrf-token": "test-csrf" } });
    expect(text(app.get("mission-detail"))).not.toContain("Accept reviewed drafts and continue");
    expect(app.fetch.mock.calls.some(([path]) => path.includes("/resume"))).toBe(false);
    expect(app.timeouts.size).toBe(0);
  });

  it("hides acceptance unless readiness includes a valid nonempty exact job set", async () => {
    for (const ownerReviewJobIds of [undefined, [], [""], ["j-root", "j-root"], [12], "j-root"]) {
      const app = setup({ missions: [mission({ status: "awaiting_review", ownerReviewReady: true, ownerReviewJobIds })] });
      await settle();
      const buttons = descendants(app.get("mission-detail")).filter(el => el.tagName === "button").map(el => el.textContent);
      expect(buttons).not.toContain("Accept reviewed drafts and continue");
      expect(app.fetch.mock.calls.some(([, options]) => options.method === "POST")).toBe(false);
    }
  });

  it("copies the reviewed job set at click and keeps the submitted set stable while pending", async () => {
    const ids = ["j-root", "j-reviewed"];
    const app = setup({ missions: [mission({ status: "awaiting_review", ownerReviewReady: true, ownerReviewJobIds: ids })] });
    await settle();
    app.confirm.mockImplementationOnce(() => {
      ids.splice(0, ids.length, "j-next-draft");
      return true;
    });
    let release!: (value: ReturnType<typeof response>) => void;
    app.fetch.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const pending = app.click("Accept reviewed drafts and continue");
    await app.click("Accept reviewed drafts and continue");
    const posts = app.fetch.mock.calls.filter(([, options]) => options.method === "POST");
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0][1].body as string)).toEqual({ jobIds: ["j-root", "j-reviewed"] });
    release(response({ mission: mission({ status: "completed" }) }));
    await pending;
    expect(posts[0][1].body).toBe(JSON.stringify({ jobIds: ["j-root", "j-reviewed"] }));
  });

  it("refreshes changed review evidence without automatically accepting a new job set", async () => {
    const app = setup({ missions: [mission({ status: "awaiting_review", ownerReviewReady: true, ownerReviewJobIds: ["j-reviewed-old"] })] });
    await settle();
    const changed = mission({ status: "awaiting_review", objective: "Read current changed drafts", ownerReviewReady: true, ownerReviewJobIds: ["j-reviewed-new"] });
    app.fetch.mockResolvedValueOnce(response({ error: "OWNER_REVIEW_CHANGED" }, 409));
    app.fetch.mockResolvedValueOnce(response({ missions: [changed], runtime: app.runtime }));
    app.fetch.mockResolvedValueOnce(response({ mission: changed }));
    await app.click("Accept reviewed drafts and continue");
    expect(app.get("note").textContent).toContain("Review changed. Read the current drafts");
    expect(app.get("note").textContent).toContain("No acceptance of a new job set was sent automatically");
    expect(text(app.get("mission-detail"))).toContain("Read current changed drafts");
    const posts = app.fetch.mock.calls.filter(([, options]) => options.method === "POST");
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0][1].body as string)).toEqual({ jobIds: ["j-reviewed-old"] });
    expect(app.fetch.mock.calls.slice(-2).map(([url]) => url)).toEqual([
      "/bff/consortium/missions", "/bff/consortium/missions/m-1",
    ]);
  });

  it("warns of uncertain cost on retry and requires cancellation confirmation", async () => {
    const app = setup({ missions: [mission({ status: "interrupted" })] });
    await settle();
    app.confirm.mockReturnValueOnce(false);
    await app.click("Retry interrupted work");
    expect(app.confirm.mock.calls[0][0]).toContain("unknown outcome or cost");
    expect(app.fetch).toHaveBeenCalledTimes(2);
    app.confirm.mockReturnValueOnce(false);
    await app.click("Cancel mission");
    expect(app.confirm.mock.calls[1][0]).toContain("cannot be undone");
    expect(app.fetch).toHaveBeenCalledTimes(2);
    app.fetch.mockResolvedValueOnce(response({ mission: mission({ status: "cancelled" }) }));
    await app.click("Cancel mission");
    expect(app.fetch.mock.calls.at(-1)![0]).toBe("/bff/consortium/missions/m-1/cancel");
    expect(text(app.get("mission-detail"))).toContain("cancelled");
    expect(descendants(app.get("mission-detail")).filter(el => el.tagName === "button")).toHaveLength(0);
  });

  it("shows server readiness rejection without inventing acceptance and displays recorded acknowledgements", async () => {
    const app = setup({ missions: [mission({ status: "awaiting_review", ownerReviewReady: true, ownerReviewJobIds: ["j-root"] })] });
    await settle();
    app.fetch.mockResolvedValueOnce(response({ error: "OWNER_REVIEW_NOT_READY" }, 409));
    await app.click("Accept reviewed drafts and continue");
    expect(app.get("note").textContent).toContain("OWNER_REVIEW_NOT_READY");
    expect(text(app.get("mission-detail"))).not.toContain("Draft acceptance recorded:");
    app.fetch.mockResolvedValueOnce(response({ mission: mission({
      status: "completed",
      ownerAcknowledgements: [{
        acknowledgementId: "ack-1", acknowledgedAtIso: "2026-12-05T21:00:00Z",
        actor: { userId: "owner-1", username: "Owner" }, jobIds: ["j-root"], scope: "LOCAL_DRAFT_REVIEW_ONLY",
      }],
    }) }));
    await app.click("Accept reviewed drafts and continue");
    expect(text(app.get("mission-detail"))).toContain("Draft acceptance recorded: Owner");
    expect(text(app.get("mission-detail"))).toContain("LOCAL_DRAFT_REVIEW_ONLY");
    const payloads = app.fetch.mock.calls.filter(([, opts]) => opts.method === "POST").map(([, opts]) => JSON.parse(opts.body as string));
    expect(payloads).toEqual([{ jobIds: ["j-root"] }, { jobIds: ["j-root"] }]);
  });

  it("pauses polling while hidden and resumes with a single timer while active", async () => {
    const app = setup({ missions: [mission()] });
    await settle();
    expect(app.timeouts.size).toBe(1);
    app.document.hidden = true;
    app.handlers.visibilitychange();
    expect(app.timeouts.size).toBe(0);
    expect(app.get("poll-note").textContent).toContain("hidden");
    app.document.hidden = false;
    app.handlers.visibilitychange();
    await settle();
    expect(app.timeouts.size).toBe(1);
    app.document.hidden = true;
    app.handlers.visibilitychange();
    await app.get("btn-refresh").onclick!();
    expect(app.timeouts.size).toBe(0);
  });

  it("ignores stale reads after mission creation and prevents overlapping writes", async () => {
    const app = setup({ missions: [mission()] });
    await settle();
    let releaseRead!: (value: ReturnType<typeof response>) => void;
    app.fetch.mockImplementationOnce(() => new Promise(resolve => { releaseRead = resolve; }));
    const stale = app.get("btn-refresh").onclick!();
    const readOptions = app.fetch.mock.calls.at(-1)![1];
    app.get("mission-objective").value = "New mission";
    let releaseCreate!: (value: ReturnType<typeof response>) => void;
    app.fetch.mockImplementationOnce(() => new Promise(resolve => { releaseCreate = resolve; }));
    const write = app.submit();
    await app.submit();
    expect(app.fetch.mock.calls.filter(([, opts]) => opts.method === "POST")).toHaveLength(1);
    expect((readOptions.signal as AbortSignal).aborted).toBe(true);
    releaseCreate(response({ mission: mission({ missionId: "m-new", objective: "New mission", status: "completed" }) }, 202));
    await write;
    releaseRead(response({ missions: [], runtime: app.runtime }));
    await stale;
    expect(text(app.get("mission-list"))).toContain("New mission");
    expect(text(app.get("mission-detail"))).toContain("m-new");
  });

  it("shows authorization failures instead of claiming mission success", async () => {
    const app = setup();
    await settle();
    app.get("mission-objective").value = "Run a mission";
    app.fetch.mockResolvedValueOnce(response({ reason: "CSRF verification failed" }, 403));
    await app.submit();
    expect(app.get("note").textContent).toContain("CSRF verification failed");
    expect(app.get("note").textContent).not.toContain("Mission accepted");
    expect(app.get("btn-create").disabled).toBe(false);
  });
});
