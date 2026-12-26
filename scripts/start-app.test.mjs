import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { appConfiguration, singleOriginHandler, startApp, verifyExistingOwner } from "./start-app.mjs";
import { createFileAuthorityStore, ensureBootstrapOwner, verifyPassword } from "../packages/persistence/dist/index.js";

const strongPassword = () => `${randomBytes(16).toString("hex")}Aa!`;
const directories = [];
const stateDir = () => {
  const path = mkdtempSync(join(tmpdir(), "worksocial-app-"));
  directories.push(path);
  return path;
};
const originalDatabaseUrl = process.env.DATABASE_URL;
before(() => { delete process.env.DATABASE_URL; });
after(() => {
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
  for (const path of directories) rmSync(path, { recursive: true, force: true });
});

async function unusedPort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function ports() {
  const result = new Set();
  while (result.size < 3) result.add(await unusedPort());
  const [port, apiPort, consolePort] = [...result];
  return { port, apiPort, consolePort };
}
function exchange(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolveResponse, reject) => {
    const req = request({
      host: "127.0.0.1", port, path, method,
      headers: { host: `localhost:${port}`, ...headers },
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolveResponse({
        status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    req.on("error", reject);
    req.end(body);
  });
}
const envFor = (allocated, extra = {}) => ({
  PORT: String(allocated.port),
  WORKSOCIAL_API_PORT: String(allocated.apiPort),
  WORKSOCIAL_CONSOLE_PORT: String(allocated.consolePort),
  WORKSOCIAL_STATE_DIR: stateDir(),
  WORKSOCIAL_OWNER_PASSWORD: strongPassword(),
  ...extra,
});

test("configuration defaults to localhost and fixtures; incomplete live credentials never enable models", () => {
  const defaults = appConfiguration({});
  assert.equal(defaults.port, 3000);
  assert.equal(defaults.publicOrigin, "http://localhost:3000");
  assert.equal(defaults.liveEnabled, false);
  for (const partial of [
    { WORKSOCIAL_CLAUDE_FIXTURE: "0" },
    { WORKSOCIAL_MODEL_TRANSPORT: "anthropic_http", ANTHROPIC_API_KEY: "test-only" },
    { WORKSOCIAL_MODEL_TRANSPORT: "cli", WORKSOCIAL_OWNER_PASSWORD: strongPassword() },
    { WORKSOCIAL_MODEL_TRANSPORT: "anthropic_http", WORKSOCIAL_ANTHROPIC_MODEL: "claude-sonnet-4-5", ANTHROPIC_API_KEY: "test-only" },
  ]) assert.equal(appConfiguration(partial).liveEnabled, false);
  const configured = {
    WORKSOCIAL_MODEL_TRANSPORT: "anthropic_http", WORKSOCIAL_ANTHROPIC_MODEL: "claude-sonnet-4-5",
    ANTHROPIC_API_KEY: "test-only", WORKSOCIAL_OWNER_PASSWORD: strongPassword(),
  };
  assert.equal(appConfiguration(configured).liveEnabled, true);
  assert.equal(appConfiguration({ ...configured, WORKSOCIAL_CLAUDE_FIXTURE: "1" }).liveEnabled, false);
});

test("public startup refuses absent, default or weak owner credentials and unsafe configuration", () => {
  for (const password of [undefined, "local-owner-change-me", "weak", "a".repeat(24)]) {
    assert.throws(() => appConfiguration({
      WORKSOCIAL_PUBLIC_ORIGIN: "https://work.example", WORKSOCIAL_OWNER_PASSWORD: password,
    }), /strong/);
  }
  for (const origin of ["file:///tmp/app", "https://user:credential@work.example", "https://work.example/path", "https://work.example/?q=x"]) {
    assert.throws(() => appConfiguration({ WORKSOCIAL_PUBLIC_ORIGIN: origin, WORKSOCIAL_OWNER_PASSWORD: strongPassword() }));
  }
  assert.throws(() => appConfiguration({ PORT: "8787" }), /must differ/);
  assert.throws(() => appConfiguration({ PORT: "NaN" }), /ports/);
  assert.throws(() => appConfiguration({ PORT: "0" }), /ports/);
});

test("existing state owner is verified without resetting credentials or corrupt data", () => {
  const dir = stateDir();
  const password = strongPassword();
  const store = createFileAuthorityStore(dir);
  ensureBootstrapOwner(store, { password });
  const path = join(dir, "authority-state.json");
  const original = readFileSync(path, "utf8");
  verifyExistingOwner(dir, password, verifyPassword);
  assert.throws(() => verifyExistingOwner(dir, strongPassword(), verifyPassword), /does not match/);
  assert.equal(readFileSync(path, "utf8"), original);
  writeFileSync(path, "{broken");
  assert.throws(() => verifyExistingOwner(dir, password, verifyPassword), /no data was reset/);
  assert.equal(readFileSync(path, "utf8"), "{broken");
});

test("single-origin app serves relative console + authenticated API and shuts all ports down", async () => {
  const allocated = await ports();
  const env = envFor(allocated);
  const app = await startApp({ env });
  try {
    assert.equal(app.liveEnabled, false);
    assert.equal(app.server.address().address, "127.0.0.1");
    assert.equal(app.apiServer.address().address, "127.0.0.1");
    assert.equal(app.consoleServer.address().address, "127.0.0.1");
    const page = await exchange(allocated.port, "/");
    assert.equal(page.status, 200);
    assert.ok(page.body.includes("/bff"));
    const health = await exchange(allocated.port, "/bff/health");
    assert.equal(health.status, 200);
    assert.equal(JSON.parse(health.body).serviceId, "api");
    const origin = `http://localhost:${allocated.port}`;
    const login = await exchange(allocated.port, "/bff/auth/login", {
      method: "POST", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ username: "owner", password: env.WORKSOCIAL_OWNER_PASSWORD }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers["set-cookie"][0].split(";")[0];
    assert.ok(login.headers["set-cookie"][0].includes("HttpOnly"));
    assert.ok(!login.headers["set-cookie"][0].includes("Secure"));
    const session = await exchange(allocated.port, "/bff/auth/session", { headers: { cookie } });
    assert.equal(session.status, 200);
    assert.equal(JSON.parse(session.body).username, "owner");
    const denied = await exchange(allocated.port, "/bff/authority/stop-switch", {
      method: "POST", headers: { origin, cookie }, body: "{}",
    });
    assert.equal(denied.status, 401);
    assert.ok(JSON.parse(denied.body).error.includes("CSRF"));
    const allowed = await exchange(allocated.port, "/bff/authority/stop-switch", {
      method: "POST", headers: { origin, cookie, "x-csrf-token": JSON.parse(session.body).csrfToken },
      body: JSON.stringify({ outboundStopped: true }),
    });
    assert.equal(allowed.status, 200);
    assert.equal(JSON.parse(allowed.body).outboundStopped, true);
  } finally {
    await app.close();
    await app.close();
  }
  assert.equal(app.server.listening, false);
  assert.equal(app.apiServer.listening, false);
  assert.equal(app.consoleServer.listening, false);
  await assert.rejects(exchange(allocated.port, "/"));
  const reopened = await startApp({ env });
  await reopened.close();
  await assert.rejects(startApp({ env: { ...env, WORKSOCIAL_OWNER_PASSWORD: strongPassword() } }), /does not match/);
});

test("proxy rejects wrong origins, forged hosts and forwarded-origin bypasses before rewriting", async () => {
  const allocated = await ports();
  const app = await startApp({ env: envFor(allocated) });
  try {
    for (const headers of [
      { origin: "https://untrusted.example" },
      { origin: `http://127.0.0.1:${allocated.consolePort}` },
      { origin: "null" },
      { "x-forwarded-host": `localhost:${allocated.port}`, "x-forwarded-proto": "http" },
    ]) {
      const result = await exchange(allocated.port, "/bff/auth/login", { method: "POST", headers, body: "{}" });
      assert.equal(result.status, 403);
    }
    assert.equal((await exchange(allocated.port, "/", { headers: { host: "untrusted.example" } })).status, 400);
    assert.equal((await exchange(allocated.port, "/", { headers: { origin: "https://untrusted.example" } })).status, 403);
    assert.equal((await exchange(allocated.port, "/", { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
    assert.equal((await exchange(allocated.port, "//untrusted.example/path")).status, 400);
  } finally {
    await app.close();
  }
});

test("configured consortium live mode never enables legacy role controls outside the budget journal", async () => {
  const allocated = await ports();
  const env = envFor(allocated, {
    WORKSOCIAL_MODEL_TRANSPORT: "anthropic_http",
    WORKSOCIAL_ANTHROPIC_MODEL: "claude-sonnet-4-5",
    ANTHROPIC_API_KEY: "unit-test-only",
    WORKSOCIAL_CLAUDE_FIXTURE: "0",
  });
  const originalFetch = globalThis.fetch;
  let modelRequests = 0;
  globalThis.fetch = async () => {
    modelRequests += 1;
    throw new Error("Real model requests forbidden in startup smoke tests");
  };
  let app;
  try {
    app = await startApp({ env });
    assert.equal(app.liveEnabled, true);
    assert.equal(process.env.WORKSOCIAL_CLAUDE_FIXTURE, undefined);
    const origin = `http://localhost:${allocated.port}`;
    const login = await exchange(allocated.port, "/bff/auth/login", {
      method: "POST", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ username: "owner", password: env.WORKSOCIAL_OWNER_PASSWORD }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers["set-cookie"][0].split(";")[0];
    const headers = { origin, cookie, "x-csrf-token": JSON.parse(login.body).csrfToken };
    const missions = await exchange(allocated.port, "/bff/consortium/missions", { headers });
    assert.equal(missions.status, 200);
    assert.equal(JSON.parse(missions.body).runtime.liveAvailable, true);
    assert.equal(JSON.parse(missions.body).runtime.transport, "anthropic_http");
    const legacy = await exchange(allocated.port, "/bff/roles/run", {
      method: "POST", headers, body: JSON.stringify({ roleId: "A01" }),
    });
    assert.equal(legacy.status, 200);
    assert.equal(JSON.parse(legacy.body).run.executionMode, "fixture");
    const evaluation = await exchange(allocated.port, "/bff/roles/evaluate-fixture", {
      method: "POST", headers, body: "{}",
    });
    assert.equal(evaluation.status, 200);
    assert.equal(modelRequests, 0);
  } finally {
    await app?.close();
    globalThis.fetch = originalFetch;
  }
});

test("external document and preview iframe navigation can open console pages, never API sessions", async () => {
  const allocated = await ports();
  const app = await startApp({ env: envFor(allocated) });
  try {
    for (const destination of ["document", "iframe"]) {
      const headers = {
        "sec-fetch-site": "cross-site",
        "sec-fetch-mode": "navigate",
        "sec-fetch-dest": destination,
      };
      for (const method of ["GET", "HEAD"]) {
        const page = await exchange(allocated.port, "/consortium", { method, headers });
        assert.equal(page.status, 200);
        assert.ok(page.headers["content-type"].includes("text/html"));
        const api = await exchange(allocated.port, "/bff/auth/session", { method, headers });
        assert.equal(api.status, 403);
      }
      assert.equal((await exchange(allocated.port, "/consortium", {
        method: "POST", headers, body: "{}",
      })).status, 403);
      assert.equal((await exchange(allocated.port, "/consortium", {
        headers: { ...headers, origin: "https://untrusted.example" },
      })).status, 403);
    }
    for (const headers of [
      { "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors", "sec-fetch-dest": "document" },
      { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "empty" },
      { "sec-fetch-site": "cross-site" },
    ]) {
      assert.equal((await exchange(allocated.port, "/consortium", { headers })).status, 403);
    }
  } finally {
    await app.close();
  }
});

test("HTTPS public origin gains Secure cookies and exactly rewrites origin without trusting forwarded headers", async () => {
  const allocated = await ports();
  const observed = [];
  const backend = createServer((req, res) => {
    observed.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { "set-cookie": ["session=test-only; HttpOnly; SameSite=Lax"], "access-control-allow-origin": "http://internal" });
    res.end("ok");
  });
  backend.listen(allocated.apiPort, "127.0.0.1");
  await once(backend, "listening");
  const proxy = createServer(singleOriginHandler(appConfiguration({
    PORT: String(allocated.port), WORKSOCIAL_API_PORT: String(allocated.apiPort),
    WORKSOCIAL_CONSOLE_PORT: String(allocated.consolePort),
    WORKSOCIAL_PUBLIC_ORIGIN: "https://work.example", WORKSOCIAL_OWNER_PASSWORD: strongPassword(),
  })));
  proxy.listen(allocated.port, "127.0.0.1");
  await once(proxy, "listening");
  try {
    const result = await exchange(allocated.port, "/bff/auth/login?test=1", {
      method: "POST", headers: { host: "work.example", origin: "https://work.example", "x-forwarded-host": "forged", forwarded: "host=forged" },
    });
    assert.equal(result.status, 200);
    assert.ok(result.headers["set-cookie"][0].includes("; Secure"));
    assert.equal(result.headers["access-control-allow-origin"], undefined);
    assert.equal(observed[0].headers.origin, `http://127.0.0.1:${allocated.consolePort}`);
    assert.equal(observed[0].headers["x-forwarded-host"], undefined);
    assert.equal(observed[0].headers.forwarded, undefined);
    assert.equal(observed[0].url, "/auth/login?test=1");
  } finally {
    await Promise.all([proxy, backend].map((server) => new Promise((resolve) => server.close(resolve))));
  }
});

test("launcher rolls back listeners when an internal port is occupied", async () => {
  const allocated = await ports();
  const blocker = createServer();
  blocker.listen(allocated.consolePort, "127.0.0.1");
  await once(blocker, "listening");
  try {
    await assert.rejects(startApp({ env: envFor(allocated) }), /startup failed/);
    await assert.rejects(exchange(allocated.apiPort, "/health"));
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test("tracked CLI handles SIGTERM cleanly without logging credentials", { timeout: 30000 }, async () => {
  const allocated = await ports();
  const env = envFor(allocated);
  const child = spawn(process.execPath, ["scripts/start-app.mjs"], {
    cwd: new URL("..", import.meta.url), env: { ...process.env, ...env, DATABASE_URL: "", WORKSOCIAL_CLAUDE_FIXTURE: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (chunk) => { logs += chunk; });
  child.stderr.on("data", (chunk) => { logs += chunk; });
  const exit = once(child, "exit");
  try {
    const readyDeadline = Date.now() + 15000;
    while (!logs.includes("WorkSocial listening") && child.exitCode === null && Date.now() < readyDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    assert.ok(logs.includes("WorkSocial listening"));
    assert.ok(logs.includes("fixture only"));
    assert.ok(!logs.includes(env.WORKSOCIAL_OWNER_PASSWORD));
    assert.equal((await exchange(allocated.port, "/bff/health")).status, 200);
    child.kill("SIGTERM");
    const [code] = await exit;
    assert.equal(code, 0);
    await assert.rejects(exchange(allocated.port, "/"));
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
});
