/**
 * Shared progressive-console layout (not full React).
 * Cycles: UX brand/a11y, unified nav bugfix, mobile viewport, cleanup.
 * External effects: NONE. Fixture UI ≠ live VERIFIED.
 */

export const CONSOLE_SHARED_CSS = `
:root {
  --ink:#1b2a22;
  --panel:#fff;
  --accent:#2f6b4f;
  --warn:#8a5a00;
  --stop:#8b1e1e;
  --ok:#1f6b45;
  --muted:#516258;
  --line:#c9d6cc;
}
* { box-sizing:border-box; }
body {
  margin:0;
  font-family:"IBM Plex Sans","Segoe UI",sans-serif;
  background:
    radial-gradient(circle at 12% 0%, #d9e7de, transparent 42%),
    linear-gradient(180deg,#e7efe9,#f6f3ec);
  color:var(--ink);
  min-height:100vh;
}
a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible {
  outline:2px solid var(--accent);
  outline-offset:2px;
}
.skip-link {
  position:absolute; left:-999px; top:auto; width:1px; height:1px; overflow:hidden;
}
.skip-link:focus {
  left:1rem; top:1rem; width:auto; height:auto; padding:.4rem .7rem;
  background:var(--panel); border:1px solid var(--line); z-index:20;
}
header {
  padding:1.25rem 1.5rem;
  border-bottom:1px solid var(--line);
  background:rgba(255,255,255,.72);
}
.brand {
  font-family:"IBM Plex Serif",Georgia,serif;
  margin:0;
  font-size:clamp(1.55rem, 3vw, 1.9rem);
  letter-spacing:-0.02em;
}
header p.lede { margin:.35rem 0 .75rem; color:var(--muted); max-width:42rem; line-height:1.45; }
nav.console-nav {
  display:flex; flex-wrap:wrap; gap:.35rem .75rem; align-items:center;
  font-size:.85rem; color:var(--muted);
}
nav.console-nav a { color:var(--ink); text-decoration:none; border-bottom:1px solid transparent; }
nav.console-nav a:hover { border-bottom-color:var(--accent); }
nav.console-nav .sep { opacity:.45; }
main { max-width:980px; margin:0 auto; padding:1.5rem; display:grid; gap:1rem; }
section { background:var(--panel); border:1px solid var(--line); padding:1rem 1.1rem; }
h2 { margin:.2rem 0 .6rem; font-size:1.05rem; }
.row { display:flex; gap:.75rem; flex-wrap:wrap; align-items:center; }
button { background:var(--accent); color:#fff; border:0; padding:.5rem .85rem; cursor:pointer; }
button.secondary { background:#405248; }
button.danger { background:var(--stop); }
table { width:100%; border-collapse:collapse; font-size:.9rem; }
th, td { text-align:left; padding:.4rem .3rem; border-bottom:1px solid #e0e7e2; vertical-align:top; }
.muted { color:var(--muted); font-size:.85rem; }
.warn { color:var(--warn); }
.ok { color:var(--ok); }
.pill { display:inline-block; padding:.15rem .45rem; border:1px solid #b7c5bb; font-size:.75rem; }
.err { color:var(--stop); font-size:.9rem; min-height:1.2em; }
.note { margin-top:1rem; font-size:.8rem; color:var(--warn); }
input, select {
  width:100%; padding:.45rem .55rem; border:1px solid #b7c5bb; margin:.25rem 0 .6rem;
}
label { font-size:.85rem; display:block; }
pre { background:#f3f6f3; padding:.75rem; overflow:auto; font-size:.8rem; }
@media (max-width:640px) {
  header { padding:1rem; }
  main { padding:1rem; }
  nav.console-nav { gap:.5rem .65rem; }
  .brand { font-size:1.45rem; }
}
`;

/** Unified owner + diagnostic nav (bug fix: soak/credentials/activation were missing on many pages). */
export function consoleNavHtml(): string {
  return `<p class="muted" id="who">Checking session…</p>
  <nav class="console-nav" aria-label="Console">
    <a href="/activation">Activation</a>
    <a href="/connections">Connections</a>
    <a href="/credentials">Credentials</a>
    <a href="/sites">Sites</a>
    <a href="/missions">Missions</a>
    <a href="/review">Review</a>
    <a href="/evidence">Evidence</a>
    <span class="sep" aria-hidden="true">·</span>
    <a href="/authority">Authority</a>
    <a href="/mapping">Mapping</a>
    <a href="/roles">Roles</a>
    <a href="/monitoring">Monitoring</a>
    <a href="/soak">Soak</a>
    <a href="/recovery">Recovery</a>
    <span class="sep" aria-hidden="true">·</span>
    <a href="/knowledge">Knowledge</a>
    <a href="/seo">SEO</a>
    <a href="/content">Content</a>
    <a href="/inbox">Inbox</a>
    <a href="/repair">Repair</a>
    <a href="/analysis">Analysis</a>
    <a href="/paid">Paid</a>
    <a href="/eval">Eval</a>
    <a href="/learning">Learning</a>
  </nav>`;
}

export function consoleApiBootScript(apiOrigin: string): string {
  return `
  const API = ${JSON.stringify(apiOrigin)};
  async function api(path, opts = {}) {
    const headers = Object.assign({ origin: window.location.origin }, opts.headers || {});
    const csrf = sessionStorage.getItem('ws_csrf');
    if (opts.method && opts.method !== 'GET' && csrf) headers['x-csrf-token'] = csrf;
    return fetch(API + path, Object.assign({}, opts, { headers, credentials: 'include' }));
  }
  function textCell(tr, value) {
    const td = document.createElement('td');
    td.textContent = value == null ? '' : String(value);
    tr.appendChild(td);
    return td;
  }
  function pillCell(tr, value) {
    const td = document.createElement('td');
    const pill = document.createElement('span');
    pill.className = 'pill';
    pill.textContent = value == null ? '' : String(value);
    td.appendChild(pill);
    tr.appendChild(td);
    return td;
  }
  async function ensureSession() {
    const session = await api('/auth/session');
    if (!session.ok) { location.href = '/login'; return null; }
    const s = await session.json();
    sessionStorage.setItem('ws_csrf', s.csrfToken);
    const who = document.getElementById('who');
    if (who) who.textContent = s.username + ' · ' + s.role + ' · local session';
    return s;
  }
`;
}

export type ConsolePageShellInput = {
  title: string;
  lede?: string;
  bodyHtml: string;
  scriptBody: string;
  apiOrigin: string;
  /** When true, omit session nav who-check boot (login only). */
  publicPage?: boolean;
};

export function consolePageShell(input: ConsolePageShellInput): string {
  const lede = input.lede
    ? `<p class="lede">${input.lede}</p>`
    : "";
  const nav = input.publicPage ? "" : consoleNavHtml();
  const boot = input.publicPage
    ? `const API = ${JSON.stringify(input.apiOrigin)};\n`
    : consoleApiBootScript(input.apiOrigin);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${input.title}</title>
  <style>${CONSOLE_SHARED_CSS}</style>
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header>
  <h1 class="brand">WorkSocial</h1>
  ${lede}
  ${nav}
</header>
<main id="main">
${input.bodyHtml}
</main>
<script>
${boot}
${input.scriptBody}
</script>
</body>
</html>`;
}

/** Brand-first login surface (cycle 1 UX). */
export function loginPageHtml(apiOrigin: string): string {
  const body = `
  <section aria-labelledby="login-heading">
    <h2 id="login-heading">Local console sign-in</h2>
    <p class="muted">Single-owner host session — no cloud IdP. This login does not connect any provider.</p>
    <form id="login">
      <label for="username">Username</label>
      <input id="username" name="username" autocomplete="username" value="owner" required />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required />
      <div class="err" id="err" role="alert" aria-live="polite"></div>
      <button type="submit">Sign in</button>
    </form>
    <p class="note">Default local password is documented in README (<code>local-owner-change-me</code>) unless <code>WORKSOCIAL_OWNER_PASSWORD</code> is set.</p>
  </section>`;

  const script = `
  document.getElementById('login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('username').value;
    const password = document.getElementById('password').value;
    const err = document.getElementById('err');
    err.textContent = '';
    const res = await fetch(API + '/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'origin': window.location.origin },
      credentials: 'include',
      body: JSON.stringify({ username, password })
    });
    if (!res.ok) {
      err.textContent = 'Login failed';
      return;
    }
    const data = await res.json();
    sessionStorage.setItem('ws_csrf', data.csrfToken);
    location.href = '/activation';
  });
`;

  return consolePageShell({
    title: "WorkSocial Local Console — Login",
    lede: "Local operations console. Progressive HTML — not full React routes. Not production-activated.",
    bodyHtml: body,
    scriptBody: script,
    apiOrigin,
    publicPage: true,
  });
}
