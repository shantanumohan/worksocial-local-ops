import { describe, expect, it } from "vitest";
import {
  aggregateCurrencyTimezoneSeries,
  CurrencyTimezoneLiveOutcome,
  evaluateCurrencyTimezoneLiveClaim,
  normalizeCurrency,
  normalizeTimezone,
} from "./currency-timezone-aggregation.js";

describe("currency-timezone aggregation (T-X060)", () => {
  it("aggregates when currency and timezone match", () => {
    const result = aggregateCurrencyTimezoneSeries([
      {
        observationId: "a",
        amountMinor: 100,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
      {
        observationId: "b",
        amountMinor: 250,
        currency: "usd",
        reportingTimezone: "America/New_York",
      },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.code).toBe("AGGREGATED");
      expect(result.totalMinor).toBe(350);
      expect(result.currency).toBe("USD");
      expect(result.reportingTimezone).toBe("America/New_York");
      expect(result.liveProviderWiring).toBe("NOT_WIRED");
      expect(result.externalEffects).toBe("NONE");
      expect(result.fixtureOnly).toBe(true);
    }
  });

  it("collapses whitespace-padded currency/timezone into a match", () => {
    expect(normalizeCurrency(" usd ")).toBe("USD");
    expect(normalizeTimezone("  America/New_York ")).toBe("America/New_York");
    const result = aggregateCurrencyTimezoneSeries([
      {
        observationId: "a",
        amountMinor: 100,
        currency: " USD ",
        reportingTimezone: " America/New_York",
      },
      {
        observationId: "b",
        amountMinor: 50,
        currency: "usd",
        reportingTimezone: "America/New_York  ",
      },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.totalMinor).toBe(150);
      expect(result.currency).toBe("USD");
      expect(result.reportingTimezone).toBe("America/New_York");
    }
  });

  it("refuses silent sum on currency mismatch", () => {
    const result = aggregateCurrencyTimezoneSeries([
      {
        observationId: "a",
        amountMinor: 100,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
      {
        observationId: "b",
        amountMinor: 200,
        currency: "EUR",
        reportingTimezone: "America/New_York",
      },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("CURRENCY_MISMATCH");
      expect(result.totalMinor).toBeNull();
      expect(result.currencies).toEqual(["USD", "EUR"]);
      expect(result.liveProviderWiring).toBe("NOT_WIRED");
    }
  });

  it("refuses silent sum on timezone mismatch", () => {
    const result = aggregateCurrencyTimezoneSeries([
      {
        observationId: "a",
        amountMinor: 100,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
      {
        observationId: "b",
        amountMinor: 200,
        currency: "USD",
        reportingTimezone: "UTC",
      },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("TIMEZONE_MISMATCH");
      expect(result.totalMinor).toBeNull();
      expect(result.reportingTimezones).toEqual(["America/New_York", "UTC"]);
    }
  });

  it("prefers CURRENCY_MISMATCH when both currency and timezone differ", () => {
    const result = aggregateCurrencyTimezoneSeries([
      {
        observationId: "a",
        amountMinor: 100,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
      {
        observationId: "b",
        amountMinor: 200,
        currency: "GBP",
        reportingTimezone: "Europe/London",
      },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("CURRENCY_MISMATCH");
      expect(result.totalMinor).toBeNull();
      expect(result.currencies).toEqual(["USD", "GBP"]);
      expect(result.reportingTimezones).toEqual([
        "America/New_York",
        "Europe/London",
      ]);
    }
  });

  it("refuses blank currency/timezone as INVALID_DIMENSION", () => {
    const result = aggregateCurrencyTimezoneSeries([
      {
        observationId: "a",
        amountMinor: 100,
        currency: "   ",
        reportingTimezone: "America/New_York",
      },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("INVALID_DIMENSION");
      expect(result.totalMinor).toBeNull();
      expect(result.liveProviderWiring).toBe("NOT_WIRED");
    }
  });

  it("refuses fractional amountMinor as INVALID_DIMENSION", () => {
    const result = aggregateCurrencyTimezoneSeries([
      {
        observationId: "a",
        amountMinor: 100,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
      {
        observationId: "b",
        amountMinor: 50.5,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("INVALID_DIMENSION");
      expect(result.totalMinor).toBeNull();
    }
  });

  it("refuses empty series as silent zero", () => {
    const result = aggregateCurrencyTimezoneSeries([]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("EMPTY_SERIES");
      expect(result.totalMinor).toBeNull();
      expect(result.externalEffects).toBe("NONE");
    }
  });

  it("G35: evaluateCurrencyTimezoneLiveClaim honesty gates", () => {
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 100,
        expectedTotalMinor: 100,
      }),
    ).toBeNull();
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 100,
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "CURRENCY_MISMATCH",
        totalMinor: null,
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
    expect(
      evaluateCurrencyTimezoneLiveClaim({ claimSilentSumOnMismatch: true })
        ?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.SILENT_SUM_ON_MISMATCH_REFUSED);
    expect(
      evaluateCurrencyTimezoneLiveClaim({ claimLiveVerified: true })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.LIVE_WIRING_CLAIM_REFUSED);
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 999,
        expectedTotalMinor: 550,
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_TOTAL_MISMATCH_REFUSED);
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 100.5,
        expectedTotalMinor: 100.5,
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 100,
        expectedTotalMinor: 100.25,
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
  });

  it("G39: refuses negative totalMinor on claimed AGGREGATED PASS", () => {
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: -1,
        expectedTotalMinor: -1,
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
  });

  it("G41: refuses negative expectedTotalMinor on claimed AGGREGATED PASS", () => {
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 100,
        expectedTotalMinor: -1,
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
  });

  it("G40: refuses unsafe-integer totalMinor on claimed AGGREGATED PASS", () => {
    const unsafe = Number.MAX_SAFE_INTEGER + 1;
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: unsafe,
        expectedTotalMinor: unsafe,
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 100,
        expectedTotalMinor: unsafe,
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
  });

  it("G38: refuses negative amountMinor as INVALID_DIMENSION", () => {
    const result = aggregateCurrencyTimezoneSeries([
      {
        observationId: "a",
        amountMinor: 100,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
      {
        observationId: "b",
        amountMinor: -1,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("INVALID_DIMENSION");
      expect(result.totalMinor).toBeNull();
    }
  });

  it("G37: refuses aggregate when total exceeds safe integer", () => {
    const huge = Number.MAX_SAFE_INTEGER - 100;
    const result = aggregateCurrencyTimezoneSeries([
      {
        observationId: "a",
        amountMinor: huge,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
      {
        observationId: "b",
        amountMinor: 200,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("INVALID_DIMENSION");
      expect(result.totalMinor).toBeNull();
    }
  });

  it("G36: refuses false PASS when claimed dimensions ≠ measured", () => {
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 550,
        expectedTotalMinor: 550,
        measuredCurrency: "USD",
        measuredReportingTimezone: "America/New_York",
        claimedCurrency: "EUR",
        claimedReportingTimezone: "America/New_York",
      })?.code,
    ).toBe(
      CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_DIMENSION_MISMATCH_REFUSED,
    );
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 550,
        expectedTotalMinor: 550,
        measuredCurrency: "USD",
        measuredReportingTimezone: "America/New_York",
        claimedCurrency: " usd ",
        claimedReportingTimezone: "UTC",
      })?.code,
    ).toBe(
      CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_DIMENSION_MISMATCH_REFUSED,
    );
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 550,
        expectedTotalMinor: 550,
        measuredCurrency: "USD",
        measuredReportingTimezone: "America/New_York",
        claimedCurrency: " USD ",
        claimedReportingTimezone: " America/New_York ",
      }),
    ).toBeNull();
  });

  it("G42: refuses blank-after-normalize dimensions on claimed AGGREGATED PASS", () => {
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 100,
        expectedTotalMinor: 100,
        measuredCurrency: "USD",
        measuredReportingTimezone: "America/New_York",
        claimedCurrency: "   ",
        claimedReportingTimezone: "America/New_York",
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 100,
        expectedTotalMinor: 100,
        measuredCurrency: "  ",
        measuredReportingTimezone: "  ",
        claimedCurrency: "  ",
        claimedReportingTimezone: "  ",
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
  });

  it("G43: refuses blank observationId as INVALID_DIMENSION", () => {
    const result = aggregateCurrencyTimezoneSeries([
      {
        observationId: "   ",
        amountMinor: 100,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("INVALID_DIMENSION");
      expect(result.totalMinor).toBeNull();
    }
  });

  it("G46: refuses case-insensitive duplicate observationId as INVALID_DIMENSION", () => {
    const dup = aggregateCurrencyTimezoneSeries([
      {
        observationId: "Obs-Case",
        amountMinor: 100,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
      {
        observationId: "obs-case",
        amountMinor: 50,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
    ]);
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.code).toBe("INVALID_DIMENSION");
      expect(dup.totalMinor).toBeNull();
      expect(dup.reasons[0]).toContain("G46");
    }
  });

  it("G45: refuses duplicate observationId (trim-equal) as INVALID_DIMENSION", () => {
    const dup = aggregateCurrencyTimezoneSeries([
      {
        observationId: "obs-dup",
        amountMinor: 100,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
      {
        observationId: "  obs-dup  ",
        amountMinor: 200,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
    ]);
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.code).toBe("INVALID_DIMENSION");
      expect(dup.totalMinor).toBeNull();
      expect(dup.reasons[0]).toContain("G45");
    }
  });

  it("G44: refuses signed-zero (-0) amountMinor and claim totals", () => {
    const signedZero = -0;
    const agg = aggregateCurrencyTimezoneSeries([
      {
        observationId: "a",
        amountMinor: signedZero,
        currency: "USD",
        reportingTimezone: "America/New_York",
      },
    ]);
    expect(agg.ok).toBe(false);
    if (!agg.ok) {
      expect(agg.code).toBe("INVALID_DIMENSION");
      expect(agg.totalMinor).toBeNull();
    }
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: signedZero,
        expectedTotalMinor: 0,
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
    expect(
      evaluateCurrencyTimezoneLiveClaim({
        claimedAggregatedPass: true,
        measuredCode: "AGGREGATED",
        totalMinor: 0,
        expectedTotalMinor: signedZero,
      })?.code,
    ).toBe(CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED);
  });
});
