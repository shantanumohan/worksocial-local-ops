import { describe, expect, it } from "vitest";
import { evaluateSyntheticLeadClassification } from "./synthetic-lead-classification.js";

describe("synthetic-lead-classification (T-US-020)", () => {
  const happy = {
    synthetic: true,
    wsSyntheticField: "true",
    correlationId: "corr-canary-1",
    wsCorrelationIdField: "corr-canary-1",
    countInCommerce: false,
    requestLiveZohoWiring: false,
  };

  it("classifies synthetic lead and excludes from commerce", () => {
    const d = evaluateSyntheticLeadClassification(happy);
    expect(d.allowed).toBe(true);
    if (!d.allowed) return;
    expect(d.code).toBe("SYNTHETIC_LEAD_CLASSIFIED_COMMERCIAL_EXCLUDED");
    expect(d.classified).toBe(true);
    expect(d.commercialExcluded).toBe(true);
    expect(d.liveZohoWiring).toBe("NOT_WIRED");
    expect(d.externalEffects).toBe("NONE");
    expect(d.chatgptAdsAccess).toBe("ACCESS_BLOCKED");
    expect(d.liveProviderSuccessClaimed).toBe(false);
  });

  it("refuses unclassified leads", () => {
    const d = evaluateSyntheticLeadClassification({
      ...happy,
      synthetic: false,
      wsSyntheticField: "false",
    });
    expect(d.allowed).toBe(false);
    if (d.allowed) return;
    expect(d.code).toBe("NOT_CLASSIFIED_AS_SYNTHETIC");
    expect(d.classified).toBe(false);
    expect(d.chatgptAdsAccess).toBe("ACCESS_BLOCKED");
  });

  it("refuses whitespace / case-variant ws_synthetic as unclassified", () => {
    for (const field of [" TRUE", "true ", "True", "TRUE", " yes"]) {
      const d = evaluateSyntheticLeadClassification({
        ...happy,
        wsSyntheticField: field,
      });
      expect(d.allowed).toBe(false);
      if (d.allowed) return;
      expect(d.code).toBe("NOT_CLASSIFIED_AS_SYNTHETIC");
    }
  });

  it("refuses correlation mismatch and null correlation field", () => {
    const mismatch = evaluateSyntheticLeadClassification({
      ...happy,
      wsCorrelationIdField: "other",
    });
    expect(mismatch.allowed).toBe(false);
    if (mismatch.allowed) return;
    expect(mismatch.code).toBe("CORRELATION_MISMATCH");
    expect(mismatch.classified).toBe(true);

    const missing = evaluateSyntheticLeadClassification({
      ...happy,
      wsCorrelationIdField: null,
    });
    expect(missing.allowed).toBe(false);
    if (missing.allowed) return;
    expect(missing.code).toBe("CORRELATION_MISMATCH");
  });

  it("refuses commerce pollution", () => {
    const d = evaluateSyntheticLeadClassification({
      ...happy,
      countInCommerce: true,
    });
    expect(d.allowed).toBe(false);
    if (d.allowed) return;
    expect(d.code).toBe("COMMERCE_POLLUTION_REFUSED");
    expect(d.commercialExcluded).toBe(true);
    expect(d.chatgptAdsAccess).toBe("ACCESS_BLOCKED");
  });

  it("refuses live Zoho wiring and live VERIFIED claims", () => {
    const wire = evaluateSyntheticLeadClassification({
      ...happy,
      requestLiveZohoWiring: true,
    });
    expect(wire.allowed).toBe(false);
    if (wire.allowed) return;
    expect(wire.code).toBe("LIVE_ZOHO_WIRING_NOT_WIRED");
    expect(wire.liveZohoWiring).toBe("NOT_WIRED");
    expect(wire.chatgptAdsAccess).toBe("ACCESS_BLOCKED");

    const verified = evaluateSyntheticLeadClassification({
      ...happy,
      claimLiveVerified: true,
    });
    expect(verified.allowed).toBe(false);
    if (verified.allowed) return;
    expect(verified.code).toBe("LIVE_ZOHO_CLAIM_REFUSED");
    expect(verified.liveProviderSuccessClaimed).toBe(false);
    expect(verified.externalEffects).toBe("NONE");
  });
});
