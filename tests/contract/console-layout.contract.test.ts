/**
 * Contract: shared console layout + rendered pages stay honest and navigable.
 * Cleanup cycle: login/soak/activation share layout tokens. External effects: NONE.
 */
import { describe, expect, it } from "vitest";
import {
  evaluateDomJourneyFixture,
  ProbeVerdict,
} from "@worksocial/domain";
import {
  FIXTURE_CONSOLE_LOGIN_JOURNEY_STEPS,
  FIXTURE_CONSOLE_SOAK_JOURNEY_STEPS,
} from "@worksocial/probes";
import {
  CONSOLE_SHARED_CSS,
  activationPage,
  analysisPage,
  consoleNavHtml,
  loginPage,
  mappingPage,
  soakPage,
} from "@worksocial/console";

describe("contract: console layout 6-cycle", () => {
  it("shared CSS includes mobile viewport rules + focus styles (cycle 4+5)", () => {
    expect(CONSOLE_SHARED_CSS).toContain("@media (max-width:640px)");
    expect(CONSOLE_SHARED_CSS).toContain(":focus-visible");
    expect(CONSOLE_SHARED_CSS).toContain(".skip-link");
    expect(CONSOLE_SHARED_CSS).toContain(".brand");
  });

  it("unified nav exposes activation, credentials, soak (cycle 2 bugfix)", () => {
    const nav = consoleNavHtml();
    expect(nav).toContain('href="/activation"');
    expect(nav).toContain('href="/credentials"');
    expect(nav).toContain('href="/soak"');
    expect(nav).toContain('id="who"');
    expect(nav).toContain('aria-label="Console"');
  });

  it("loginPage HTML passes console login journey steps (cycle 1+3)", () => {
    const html = loginPage("http://127.0.0.1:8787");
    const evaluated = evaluateDomJourneyFixture({
      html,
      steps: FIXTURE_CONSOLE_LOGIN_JOURNEY_STEPS,
    });
    expect(evaluated.verdict).toBe(ProbeVerdict.SUCCESS);
    expect(html).toContain("WorkSocial");
    expect(html).toContain("aria-live");
  });

  it("soakPage keeps honesty + full nav (cycle 2+6)", () => {
    const html = soakPage("http://127.0.0.1:8787");
    const evaluated = evaluateDomJourneyFixture({
      html,
      steps: FIXTURE_CONSOLE_SOAK_JOURNEY_STEPS,
    });
    expect(evaluated.verdict).toBe(ProbeVerdict.SUCCESS);
    expect(html).toContain("ACCEPTED ≠ VERIFIED");
    expect(html).toContain("Never silently VERIFIED");
  });

  it("activationPage uses shared shell tokens (cycle 4 cleanup)", () => {
    const html = activationPage("http://127.0.0.1:8787");
    expect(html).toContain('class="brand"');
    expect(html).toContain('class="skip-link"');
    expect(html).toContain('name="viewport"');
    expect(html).toContain('href="/credentials"');
    expect(html).toContain('id="main"');
    expect(html).toContain("Start activation");
  });

  it("analysis seed button calls analysis endpoints, not /paid/seed", () => {
    const html = analysisPage("http://127.0.0.1:8787");
    expect(html).toContain("/analysis/save-hypothesis");
    expect(html).toContain("/analysis/save-brief");
    expect(html).toContain("/analysis/save-definition");
    const handler = html.slice(html.indexOf("btn-seed-hyp"));
    expect(handler).toContain("/analysis/save-hypothesis");
    expect(handler).not.toContain("/paid/seed");
  });

  it("mapping page never falls authorized back to writeReadiness", () => {
    const html = mappingPage("http://127.0.0.1:8787");
    expect(html).toContain("Never fall back authorized→writeReadiness");
    expect(html).not.toMatch(/labels\.authorized : b\.writeReadiness/);
    expect(html).toContain("replaceChildren");
  });

  it("soak page renders human status summary before raw JSON", () => {
    const html = soakPage("http://127.0.0.1:8787");
    expect(html).toContain('id="status-summary"');
    expect(html).toContain("Status summary");
    expect(html).toContain("Pilot gate");
  });
});
