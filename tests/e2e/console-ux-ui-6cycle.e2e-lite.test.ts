/**
 * E2E-lite (offline): console UX / UI / Playwright fixture journeys across 6-cycle work.
 * External effects: NONE. Fixture DOM ≠ live Playwright VERIFIED.
 */
import { describe, expect, it } from "vitest";
import {
  evaluateDomJourneyFixture,
  ProbeMode,
  ProbeVerdict,
} from "@worksocial/domain";
import {
  FIXTURE_CONSOLE_LOGIN_HTML,
  FIXTURE_CONSOLE_LOGIN_JOURNEY_STEPS,
  FIXTURE_CONSOLE_SOAK_HTML,
  FIXTURE_CONSOLE_SOAK_JOURNEY_STEPS,
  FIXTURE_DOM_TARGETS,
  runDomJourneyProbe,
} from "@worksocial/probes";
import { activationPage, loginPage } from "@worksocial/console";

describe("e2e-lite: console UX/UI 6-cycle fixture journeys", () => {
  it("login fixture has brand, skip-link, viewport, aria-live (cycle 1+5)", () => {
    const evaluated = evaluateDomJourneyFixture({
      html: FIXTURE_CONSOLE_LOGIN_HTML,
      steps: FIXTURE_CONSOLE_LOGIN_JOURNEY_STEPS,
    });
    expect(evaluated.verdict).toBe(ProbeVerdict.SUCCESS);
    expect(evaluated.passedStepIds).toContain("brand");
    expect(evaluated.passedStepIds).toContain("skip-link");
    expect(evaluated.passedStepIds).toContain("aria-live");
    expect(FIXTURE_CONSOLE_LOGIN_HTML).toContain('name="viewport"');
    expect(FIXTURE_CONSOLE_LOGIN_HTML).toContain("width=device-width");
  });

  it("soak fixture keeps unified nav + ACCEPTED ≠ VERIFIED honesty (cycle 2+5)", () => {
    const evaluated = evaluateDomJourneyFixture({
      html: FIXTURE_CONSOLE_SOAK_HTML,
      steps: FIXTURE_CONSOLE_SOAK_JOURNEY_STEPS,
    });
    expect(evaluated.verdict).toBe(ProbeVerdict.SUCCESS);
    expect(FIXTURE_CONSOLE_SOAK_HTML).toContain('href="/credentials"');
    expect(FIXTURE_CONSOLE_SOAK_HTML).toContain("ACCEPTED ≠ VERIFIED");
    expect(FIXTURE_CONSOLE_SOAK_HTML).toContain("NOT_WIRED");
  });

  it("DOM probe catalog registers console targets and stays fixture-only live", async () => {
    expect(FIXTURE_DOM_TARGETS["fixture-console-login"]).toBeDefined();
    expect(FIXTURE_DOM_TARGETS["fixture-console-soak"]).toBeDefined();

    const login = await runDomJourneyProbe({
      targetId: "fixture-console-login",
      mode: ProbeMode.FIXTURE,
      nowIso: "2026-11-29T16:00:00.000Z",
    });
    expect(login.verdict).toBe(ProbeVerdict.SUCCESS);
    expect(login.mode).toBe(ProbeMode.FIXTURE);

    const live = await runDomJourneyProbe({
      targetId: "fixture-console-soak",
      mode: ProbeMode.LIVE,
      nowIso: "2026-11-29T16:00:00.000Z",
    });
    expect(live.verdict).toBe(ProbeVerdict.NOT_WIRED);
  });

  it("login → activation critical-path markers (rendered pages)", () => {
    const loginHtml = loginPage("http://fixture.local");
    const activationHtml = activationPage("http://fixture.local");
    const loginEval = evaluateDomJourneyFixture({
      html: loginHtml,
      steps: FIXTURE_CONSOLE_LOGIN_JOURNEY_STEPS,
    });
    expect(loginEval.verdict).toBe(ProbeVerdict.SUCCESS);
    expect(loginHtml).toContain("location.href = '/activation'");
    expect(activationHtml).toContain("Start activation");
    expect(activationHtml).toContain("Progress");
    expect(activationHtml).toContain('href="/credentials"');
    expect(activationHtml).toContain('name="viewport"');
  });
});
