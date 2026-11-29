/**
 * Offline fixture catalog for HTTP/DOM probes (CI-safe, no network).
 * Console UX/UI fixtures are progressive-HTML snapshots — not live VERIFIED browser runs.
 */

import type { DomJourneyStep, HttpProbeExpectation } from "@worksocial/domain";

export const FIXTURE_CONTACT_HTML = `<!doctype html>
<html lang="en">
<head><title>WorkSocial Contact</title></head>
<body>
  <h1>Contact WorkSocial</h1>
  <a href="/tour">Book a tour</a>
  <form id="contact" action="/api/forms/contact" method="post">
    <label>Email <input name="email" type="email" required /></label>
    <label>Name <input name="name" type="text" required /></label>
    <button type="submit">Submit</button>
  </form>
</body>
</html>`;

/** Cycle 3 Playwright/DOM fixture: brand-first login a11y surface (fixture-only). */
export const FIXTURE_CONSOLE_LOGIN_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>WorkSocial Local Console — Login</title>
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header>
  <h1 class="brand">WorkSocial</h1>
  <p class="lede">Local operations console. Progressive HTML — not full React routes. Not production-activated.</p>
</header>
<main id="main">
  <section aria-labelledby="login-heading">
    <h2 id="login-heading">Local console sign-in</h2>
    <form id="login">
      <label for="username">Username</label>
      <input id="username" name="username" autocomplete="username" value="owner" required />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required />
      <div class="err" id="err" role="alert" aria-live="polite"></div>
      <button type="submit">Sign in</button>
    </form>
  </section>
</main>
</body>
</html>`;

/** Cycle 5 mobile + cycle 2 honesty: soak page snapshot with unified nav. */
export const FIXTURE_CONSOLE_SOAK_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>WorkSocial — Soak / acceptance evidence</title>
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header>
  <h1 class="brand">WorkSocial</h1>
  <p class="muted" id="who">owner · OWNER · local session</p>
  <nav class="console-nav" aria-label="Console">
    <a href="/activation">Activation</a>
    <a href="/credentials">Credentials</a>
    <a href="/soak">Soak</a>
    <a href="/authority">Authority</a>
  </nav>
</header>
<main id="main">
  <section>
    <h2>R1 soak / acceptance evidence (M9)</h2>
    <p class="muted"><strong>ACCEPTED ≠ VERIFIED</strong> — never silently VERIFIED for live.</p>
    <p class="warn" id="temporal-warn" role="status">Live CMS/GSC/GA4/Zoho remain NOT_WIRED. Temporal cluster NOT_WIRED.</p>
    <button id="btn-run" type="button">Run fixture soak</button>
  </section>
  <section>
    <h2>Status summary</h2>
    <table>
      <tbody id="status-summary">
        <tr><td>Pilot gate</td><td>NOT_MET</td></tr>
        <tr><td>Honesty</td><td>ACCEPTED ≠ VERIFIED · never silently VERIFIED</td></tr>
      </tbody>
    </table>
    <pre id="status">{"liveWiring":{"cms":"NOT_WIRED"}}</pre>
  </section>
</main>
</body>
</html>`;

export const FIXTURE_HTTP_TARGETS: Record<
  string,
  {
    url: string;
    statusCode: number;
    body: string;
    expectation: HttpProbeExpectation;
  }
> = {
  "fixture-contact": {
    url: "https://example.worksocial.local/contact",
    statusCode: 200,
    body: FIXTURE_CONTACT_HTML,
    expectation: {
      statusCode: 200,
      bodyContains: ["Contact WorkSocial", 'id="contact"', "Submit"],
      maxLatencyMs: null,
    },
  },
  "fixture-contact-broken": {
    url: "https://example.worksocial.local/contact-broken",
    statusCode: 500,
    body: "Internal Server Error",
    expectation: {
      statusCode: 200,
      bodyContains: ["Contact WorkSocial"],
      maxLatencyMs: null,
    },
  },
};

export const FIXTURE_DOM_JOURNEY_STEPS: DomJourneyStep[] = [
  {
    stepId: "form-visible",
    target: 'id="contact"',
    action: "assert_visible",
    expected: null,
  },
  {
    stepId: "cta-text",
    target: "Book a tour",
    action: "assert_text",
    expected: "Book a tour",
  },
  {
    stepId: "tour-href",
    target: 'href="/tour"',
    action: "assert_href",
    expected: "/tour",
  },
  {
    stepId: "submit-button",
    target: "Submit",
    action: "assert_visible",
    expected: null,
  },
];

/** Critical-path console login journey (Playwright fixture path / e2e-lite). */
export const FIXTURE_CONSOLE_LOGIN_JOURNEY_STEPS: DomJourneyStep[] = [
  {
    stepId: "brand",
    target: 'class="brand"',
    action: "assert_text",
    expected: "WorkSocial",
  },
  {
    stepId: "skip-link",
    target: 'class="skip-link"',
    action: "assert_text",
    expected: "Skip to content",
  },
  {
    stepId: "viewport",
    target: 'name="viewport"',
    action: "assert_visible",
    expected: null,
  },
  {
    stepId: "login-form",
    target: 'id="login"',
    action: "assert_visible",
    expected: null,
  },
  {
    stepId: "aria-live",
    target: 'aria-live="polite"',
    action: "assert_visible",
    expected: null,
  },
  {
    stepId: "sign-in",
    target: "Sign in",
    action: "assert_visible",
    expected: null,
  },
];

/** Soak honesty + unified nav journey (mobile viewport meta included). */
export const FIXTURE_CONSOLE_SOAK_JOURNEY_STEPS: DomJourneyStep[] = [
  {
    stepId: "brand",
    target: 'class="brand"',
    action: "assert_text",
    expected: "WorkSocial",
  },
  {
    stepId: "viewport-mobile",
    target: "width=device-width",
    action: "assert_visible",
    expected: null,
  },
  {
    stepId: "credentials-nav",
    target: 'href="/credentials"',
    action: "assert_href",
    expected: "/credentials",
  },
  {
    stepId: "activation-nav",
    target: 'href="/activation"',
    action: "assert_href",
    expected: "/activation",
  },
  {
    stepId: "accepted-ne-verified",
    target: "ACCEPTED ≠ VERIFIED",
    action: "assert_text",
    expected: "ACCEPTED ≠ VERIFIED",
  },
  {
    stepId: "not-wired",
    target: "NOT_WIRED",
    action: "assert_visible",
    expected: null,
  },
  {
    stepId: "run-fixture",
    target: 'id="btn-run"',
    action: "assert_visible",
    expected: null,
  },
  {
    stepId: "status-summary",
    target: 'id="status-summary"',
    action: "assert_visible",
    expected: null,
  },
];

export const FIXTURE_DOM_TARGETS: Record<
  string,
  {
    html: string;
    steps: DomJourneyStep[];
  }
> = {
  "fixture-contact": {
    html: FIXTURE_CONTACT_HTML,
    steps: FIXTURE_DOM_JOURNEY_STEPS,
  },
  "fixture-console-login": {
    html: FIXTURE_CONSOLE_LOGIN_HTML,
    steps: FIXTURE_CONSOLE_LOGIN_JOURNEY_STEPS,
  },
  "fixture-console-soak": {
    html: FIXTURE_CONSOLE_SOAK_HTML,
    steps: FIXTURE_CONSOLE_SOAK_JOURNEY_STEPS,
  },
};

/** Approved live HTTP probe hosts (hostname only). Empty = live probes not bound. */
export function approvedLiveProbeHosts(): readonly string[] {
  const raw = process.env.WORKSOCIAL_PROBE_ALLOWED_HOSTS ?? "";
  return raw
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}
