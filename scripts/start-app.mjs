import { createServer, request as httpRequest } from "node:http";
import { lstatSync, mkdirSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";

const localDefaultPassword = "local-owner-change-me";
const loopbackNames = new Set(["localhost", "127.0.0.1", "[::1]"]);
const hopHeaders = [
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade",
];

function portNumber(value, fallback) {
  const port = Number(value ?? fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("App ports must be integers between 1 and 65535");
  }
  return port;
}

export function strongOwnerPassword(password) {
  return typeof password === "string" && password.length >= 16 &&
    password.length <= 1024 && !/(password|change.?me|letmein)/i.test(password) &&
    [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length >= 3;
}

export function appConfiguration(env = process.env) {
  const port = portNumber(env.PORT, 3000);
  const publicUrl = new URL(env.WORKSOCIAL_PUBLIC_ORIGIN ?? `http://localhost:${port}`);
  if (!["http:", "https:"].includes(publicUrl.protocol) || publicUrl.username ||
      publicUrl.password || publicUrl.pathname !== "/" || publicUrl.search || publicUrl.hash) {
    throw new Error("WORKSOCIAL_PUBLIC_ORIGIN must be an HTTP(S) origin without credentials, path or query");
  }
  const apiPort = portNumber(env.WORKSOCIAL_API_PORT, 8787);
  const consolePort = portNumber(env.WORKSOCIAL_CONSOLE_PORT, 8788);
  if (new Set([port, apiPort, consolePort]).size !== 3) {
    throw new Error("PORT, WORKSOCIAL_API_PORT and WORKSOCIAL_CONSOLE_PORT must differ");
  }
  const explicitStrongOwner = strongOwnerPassword(env.WORKSOCIAL_OWNER_PASSWORD);
  if (!loopbackNames.has(publicUrl.hostname) && !explicitStrongOwner) {
    throw new Error("A nonloopback public origin requires an explicit strong WORKSOCIAL_OWNER_PASSWORD");
  }
  const liveEnabled = env.WORKSOCIAL_MODEL_TRANSPORT === "anthropic_http" &&
    /^claude-[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(env.WORKSOCIAL_ANTHROPIC_MODEL ?? "") &&
    Boolean(env.ANTHROPIC_API_KEY?.trim()) && explicitStrongOwner &&
    env.WORKSOCIAL_CLAUDE_FIXTURE !== "1";
  return {
    port, apiPort, consolePort, publicOrigin: publicUrl.origin, publicHost: publicUrl.host,
    listenHost: loopbackNames.has(publicUrl.hostname)
      ? publicUrl.hostname === "[::1]" ? "::1" : "127.0.0.1"
      : "0.0.0.0",
    secureCookies: publicUrl.protocol === "https:", liveEnabled,
    ownerPassword: env.WORKSOCIAL_OWNER_PASSWORD ?? localDefaultPassword,
    stateDir: env.WORKSOCIAL_STATE_DIR ? resolve(env.WORKSOCIAL_STATE_DIR) : undefined,
  };
}

export function verifyExistingOwner(stateDir, password, verifyPassword) {
  let metadata;
  try {
    metadata = lstatSync(join(stateDir, "authority-state.json"));
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw new Error("Cannot inspect existing owner state");
  }
  if (!metadata.isFile() || metadata.isSymbolicLink()) throw new Error("Owner state must be a regular file");
  let state;
  try {
    state = JSON.parse(readFileSync(join(stateDir, "authority-state.json"), "utf8"));
  } catch {
    throw new Error("Cannot read existing owner state; no data was reset");
  }
  if (state.version !== 1 || !Array.isArray(state.users)) {
    throw new Error("Unsupported owner state; no data was reset");
  }
  const owner = state.users.find((user) => typeof user.username === "string" && user.username.toLowerCase() === "owner");
  if (!owner) return;
  let matches = false;
  try {
    matches = !owner.disabled && owner.role === "administrator" &&
      typeof owner.passwordVerifier === "string" && verifyPassword(password, owner.passwordVerifier);
  } catch {
    matches = false;
  }
  if (!matches) {
    throw new Error("Configured owner credential does not match the existing active administrator; no password or data was reset");
  }
}

function cleanHeaders(headers) {
  const clean = { ...headers };
  for (const header of [...hopHeaders, ...(String(headers.connection ?? "").toLowerCase().split(",").map((x) => x.trim()))]) {
    delete clean[header];
  }
  return clean;
}

export function singleOriginHandler(config) {
  const consoleOrigin = `http://127.0.0.1:${config.consolePort}`;
  return (req, res) => {
    const reject = (status) => {
      req.resume();
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify({ error: status === 403 ? "ORIGIN_REFUSED" : "INVALID_REQUEST" }));
    };
    // Forwarded headers never establish identity. Check the public boundary
    // before translating its origin into the API's loopback session binding.
    if (req.headers.host !== config.publicHost || !req.url?.startsWith("/") || req.url.startsWith("//")) {
      reject(400);
      return;
    }
    const url = new URL(req.url, config.publicOrigin);
    const isApi = url.pathname === "/bff" || url.pathname.startsWith("/bff/");
    const consoleNavigation = !isApi &&
      ["GET", "HEAD"].includes(req.method ?? "GET") &&
      req.headers["sec-fetch-mode"] === "navigate" &&
      ["document", "iframe"].includes(req.headers["sec-fetch-dest"]);
    const origin = req.headers.origin;
    if ((origin !== undefined && origin !== config.publicOrigin) ||
        (!["GET", "HEAD", "OPTIONS"].includes(req.method ?? "GET") && origin !== config.publicOrigin) ||
        (req.headers["sec-fetch-site"] === "cross-site" && !consoleNavigation)) {
      reject(403);
      return;
    }
    const port = isApi ? config.apiPort : config.consolePort;
    const headers = cleanHeaders(req.headers);
    for (const name of Object.keys(headers)) {
      if (name === "forwarded" || name.startsWith("x-forwarded-") || name === "x-real-ip") delete headers[name];
    }
    headers.host = `127.0.0.1:${port}`;
    // Safe GETs may omit Origin; explicitly pin their loopback session origin.
    headers.origin = consoleOrigin;
    const upstream = httpRequest({
      host: "127.0.0.1", port, method: req.method,
      path: `${isApi ? url.pathname.slice(4) || "/" : url.pathname}${url.search}`,
      headers,
    }, (upstreamResponse) => {
      const responseHeaders = cleanHeaders(upstreamResponse.headers);
      for (const name of Object.keys(responseHeaders)) {
        if (name.startsWith("access-control-")) delete responseHeaders[name];
      }
      if (config.secureCookies && responseHeaders["set-cookie"]) {
        responseHeaders["set-cookie"] = responseHeaders["set-cookie"].map(
          (cookie) => /;\s*secure(?:;|$)/i.test(cookie) ? cookie : `${cookie}; Secure`,
        );
      }
      res.writeHead(upstreamResponse.statusCode ?? 502, responseHeaders);
      upstreamResponse.on("error", () => res.destroy());
      upstreamResponse.pipe(res);
    });
    upstream.on("error", () => {
      if (res.headersSent) res.destroy();
      else {
        res.writeHead(502, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify({ error: "BACKEND_UNAVAILABLE" }));
      }
    });
    req.on("aborted", () => upstream.destroy());
    res.on("close", () => {
      if (!res.writableFinished) upstream.destroy();
    });
    req.pipe(upstream);
  };
}

function listen(server, port, host) {
  return new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolveListen();
    });
  });
}

function closeServer(server) {
  return new Promise((resolveClose) => {
    const timer = setTimeout(() => server.closeAllConnections(), 5000);
    timer.unref();
    server.close(() => {
      clearTimeout(timer);
      resolveClose();
    });
    server.closeIdleConnections();
  });
}

export async function startApp({ env = process.env } = {}) {
  const config = appConfiguration(env);
  const persistence = await import("../packages/persistence/dist/index.js");
  const stateDir = config.stateDir ?? persistence.resolveWorkSocialStateDir();
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const stateMetadata = lstatSync(stateDir);
  if (!stateMetadata.isDirectory() || stateMetadata.isSymbolicLink() ||
      (process.getuid && stateMetadata.uid !== process.getuid())) {
    throw new Error("State directory must be a directory owned by this process user, not a symlink");
  }
  verifyExistingOwner(stateDir, config.ownerPassword, persistence.verifyPassword);

  const modelEnvNames = ["WORKSOCIAL_CLAUDE_FIXTURE", "WORKSOCIAL_MODEL_TRANSPORT", "WORKSOCIAL_ANTHROPIC_MODEL", "ANTHROPIC_API_KEY"];
  const priorEnv = Object.fromEntries(modelEnvNames.map((key) => [key, process.env[key]]));
  const selectedEnv = {
    // The legacy runner treats only "0" as live. Leave it unset for the
    // separately configured consortium runner, whose budget journal gates calls.
    WORKSOCIAL_CLAUDE_FIXTURE: config.liveEnabled ? undefined : "1",
    WORKSOCIAL_MODEL_TRANSPORT: env.WORKSOCIAL_MODEL_TRANSPORT,
    WORKSOCIAL_ANTHROPIC_MODEL: env.WORKSOCIAL_ANTHROPIC_MODEL,
    ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY,
  };
  const restoreEnv = () => {
    for (const key of modelEnvNames) {
      if (priorEnv[key] === undefined) delete process.env[key];
      else process.env[key] = priorEnv[key];
    }
  };
  for (const key of modelEnvNames) {
    if (selectedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = selectedEnv[key];
  }
  const servers = [];
  let closing;
  const close = () => closing ??= (async () => {
    try {
      for (const server of [...servers].reverse()) await closeServer(server);
    } finally {
      restoreEnv();
    }
  })();
  try {
    const { startApiServer } = await import("../apps/api/dist/index.js");
    const { startConsoleServer } = await import("../apps/console/dist/index.js");
    const api = await startApiServer({
      stateDir, port: config.apiPort, consolePort: config.consolePort,
      ownerPassword: config.ownerPassword, skipTemporalBind: true,
    });
    servers.push(api.server);
    await listen(api.server, config.apiPort, "127.0.0.1");
    const consoleServer = startConsoleServer({ port: config.consolePort, apiOrigin: "/bff" });
    servers.push(consoleServer);
    await listen(consoleServer, config.consolePort, "127.0.0.1");
    const server = createServer(singleOriginHandler(config));
    servers.push(server);
    await listen(server, config.port, config.listenHost);
    return {
      server, apiServer: api.server, consoleServer, close,
      publicOrigin: config.publicOrigin, liveEnabled: config.liveEnabled,
    };
  } catch {
    await close();
    throw new Error("App startup failed; check configured ports and state access. No credentials were logged or reset.");
  }
}

async function main() {
  let app;
  try {
    app = await startApp();
    console.log(`WorkSocial listening at ${app.publicOrigin}; model execution ${app.liveEnabled ? "configured (provider access unverified)" : "fixture only"}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await app.close();
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main();
}
