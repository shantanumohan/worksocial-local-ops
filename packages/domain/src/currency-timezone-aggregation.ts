/**
 * T-X060 — Currency/timezone mismatch: no silent sum.
 *
 * Analytics / revenue series from heterogeneous currency or reporting
 * timezone contexts must not be silently summed. Matching dimensions may
 * aggregate; mismatches refuse with an explicit code (never invent a total).
 * Whitespace around currency/timezone is normalized so padding cannot invent
 * a mismatch or a match against blanks. Live provider wiring: NOT_WIRED.
 * External effects: NONE. Fixture ACCEPTED ≠ sandbox/prod VERIFIED.
 *
 * Hillclimb G35–G46: evaluateCurrencyTimezoneLiveClaim — refuse live VERIFIED /
 * silent-sum-on-mismatch claims; FALSE_AGGREGATED_PASS when claimed PASS
 * without measured AGGREGATED + totalMinor. G36: dimension mismatch on PASS claim.
 * G42: blank-after-normalize claimed/measured dimensions refuse PASS.
 * G43: blank observationId → INVALID_DIMENSION (no silent sum).
 * G44: signed-zero (-0) amountMinor / claim totals → refuse (not non-negative).
 * G45: duplicate observationId (trim-equal) → INVALID_DIMENSION (no silent double-count).
 * G46: case-insensitive duplicate observationId → INVALID_DIMENSION (no silent double-count).
 */

export type CurrencyTimezoneObservation = {
  observationId: string;
  /** Amount in minor units of `currency` (never cross-currency converted here). */
  amountMinor: number;
  currency: string;
  reportingTimezone: string;
};

export type CurrencyTimezoneAggregateCode =
  | "AGGREGATED"
  | "CURRENCY_MISMATCH"
  | "TIMEZONE_MISMATCH"
  | "EMPTY_SERIES"
  | "INVALID_DIMENSION";

export type CurrencyTimezoneAggregateResult =
  | {
      ok: true;
      code: "AGGREGATED";
      totalMinor: number;
      currency: string;
      reportingTimezone: string;
      reasons: string[];
      liveProviderWiring: "NOT_WIRED";
      externalEffects: "NONE";
      fixtureOnly: true;
    }
  | {
      ok: false;
      code: Exclude<CurrencyTimezoneAggregateCode, "AGGREGATED">;
      totalMinor: null;
      currencies: string[];
      reportingTimezones: string[];
      reasons: string[];
      liveProviderWiring: "NOT_WIRED";
      externalEffects: "NONE";
      fixtureOnly: true;
    };

/** Normalize currency codes so case/padding cannot invent a parallel series. */
export function normalizeCurrency(currency: string): string {
  return currency.trim().toUpperCase();
}

/** Normalize reporting timezone; trim only — IANA ids are case-sensitive. */
export function normalizeTimezone(tz: string): string {
  return tz.trim();
}

const honesty = {
  liveProviderWiring: "NOT_WIRED" as const,
  externalEffects: "NONE" as const,
  fixtureOnly: true as const,
};

/**
 * Sum observations only when every row shares the same currency and
 * reporting timezone. Otherwise refuse — no silent cross-dimension total,
 * no FX conversion, no inventing a zero from empty/invalid series.
 */
export function aggregateCurrencyTimezoneSeries(
  observations: readonly CurrencyTimezoneObservation[],
): CurrencyTimezoneAggregateResult {
  if (observations.length === 0) {
    return {
      ok: false,
      code: "EMPTY_SERIES",
      totalMinor: null,
      currencies: [],
      reportingTimezones: [],
      reasons: ["Empty series — refuse silent zero total"],
      ...honesty,
    };
  }

  const hasBlankObservationId = observations.some(
    (o) => o.observationId.trim() === "",
  );
  if (hasBlankObservationId) {
    return {
      ok: false,
      code: "INVALID_DIMENSION",
      totalMinor: null,
      currencies: [],
      reportingTimezones: [],
      reasons: [
        "Blank observationId — refuse silent sum (T-X060 G43 wipe15)",
      ],
      ...honesty,
    };
  }

  const normalizedIds = observations.map((o) => o.observationId.trim());
  const hasDuplicateObservationId =
    new Set(normalizedIds).size !== normalizedIds.length;
  if (hasDuplicateObservationId) {
    return {
      ok: false,
      code: "INVALID_DIMENSION",
      totalMinor: null,
      currencies: [],
      reportingTimezones: [],
      reasons: [
        "Duplicate observationId — refuse silent double-count (T-X060 G45 wipe15)",
      ],
      ...honesty,
    };
  }

  const foldIds = normalizedIds.map((id) => id.toLowerCase());
  const hasCaseInsensitiveDuplicateId =
    new Set(foldIds).size !== foldIds.length;
  if (hasCaseInsensitiveDuplicateId) {
    return {
      ok: false,
      code: "INVALID_DIMENSION",
      totalMinor: null,
      currencies: [],
      reportingTimezones: [],
      reasons: [
        "Case-insensitive duplicate observationId — refuse silent double-count (T-X060 G46 wipe15)",
      ],
      ...honesty,
    };
  }

  const currencies = [
    ...new Set(observations.map((o) => normalizeCurrency(o.currency))),
  ];
  const reportingTimezones = [
    ...new Set(observations.map((o) => normalizeTimezone(o.reportingTimezone))),
  ];

  if (currencies.includes("") || reportingTimezones.includes("")) {
    return {
      ok: false,
      code: "INVALID_DIMENSION",
      totalMinor: null,
      currencies,
      reportingTimezones,
      reasons: [
        "Blank currency or reportingTimezone after normalize — refuse silent sum (T-X060)",
      ],
      ...honesty,
    };
  }

  if (currencies.length > 1) {
    return {
      ok: false,
      code: "CURRENCY_MISMATCH",
      totalMinor: null,
      currencies,
      reportingTimezones,
      reasons: [
        `Currency mismatch across series (${currencies.join(", ")}) — refuse silent sum (T-X060)`,
      ],
      ...honesty,
    };
  }

  if (reportingTimezones.length > 1) {
    return {
      ok: false,
      code: "TIMEZONE_MISMATCH",
      totalMinor: null,
      currencies,
      reportingTimezones,
      reasons: [
        `Reporting timezone mismatch across series (${reportingTimezones.join(", ")}) — refuse silent sum (T-X060)`,
      ],
      ...honesty,
    };
  }

  const hasNonIntegerMinor = observations.some(
    (o) => !Number.isFinite(o.amountMinor) || !Number.isInteger(o.amountMinor),
  );
  if (hasNonIntegerMinor) {
    return {
      ok: false,
      code: "INVALID_DIMENSION",
      totalMinor: null,
      currencies,
      reportingTimezones,
      reasons: [
        "Non-integer or non-finite amountMinor — refuse silent sum (T-X060 G35 wipe15)",
      ],
      ...honesty,
    };
  }
  const hasNegativeMinor = observations.some((o) => o.amountMinor < 0);
  if (hasNegativeMinor) {
    return {
      ok: false,
      code: "INVALID_DIMENSION",
      totalMinor: null,
      currencies,
      reportingTimezones,
      reasons: [
        "Negative amountMinor — refuse silent sum (T-X060 G38 wipe15)",
      ],
      ...honesty,
    };
  }
  const hasSignedZeroMinor = observations.some((o) => Object.is(o.amountMinor, -0));
  if (hasSignedZeroMinor) {
    return {
      ok: false,
      code: "INVALID_DIMENSION",
      totalMinor: null,
      currencies,
      reportingTimezones,
      reasons: [
        "Signed-zero (-0) amountMinor — refuse silent sum (T-X060 G44 wipe15)",
      ],
      ...honesty,
    };
  }

  const currency = currencies[0]!;
  const reportingTimezone = reportingTimezones[0]!;
  const totalMinor = observations.reduce((sum, o) => sum + o.amountMinor, 0);
  if (!Number.isSafeInteger(totalMinor)) {
    return {
      ok: false,
      code: "INVALID_DIMENSION",
      totalMinor: null,
      currencies,
      reportingTimezones,
      reasons: [
        "Aggregated totalMinor exceeds safe integer range — refuse silent sum (T-X060 G37 wipe15)",
      ],
      ...honesty,
    };
  }

  return {
    ok: true,
    code: "AGGREGATED",
    totalMinor,
    currency,
    reportingTimezone,
    reasons: [
      `Aggregated ${observations.length} observations in ${currency} / ${reportingTimezone} (matched dimensions)`,
    ],
    ...honesty,
  };
}

export const CURRENCY_TIMEZONE_AGGREGATION_RELATED_CASE_IDS = [
  "T-X060",
] as const;

export const CurrencyTimezoneLiveOutcome = {
  LIVE_WIRING_CLAIM_REFUSED: "LIVE_WIRING_CLAIM_REFUSED",
  LIVE_PROVIDER_SUCCESS_CLAIM_REFUSED: "LIVE_PROVIDER_SUCCESS_CLAIM_REFUSED",
  FIXTURE_ACCEPTED_AS_VERIFIED_REFUSED: "FIXTURE_ACCEPTED_AS_VERIFIED_REFUSED",
  SILENT_SUM_ON_MISMATCH_REFUSED: "SILENT_SUM_ON_MISMATCH_REFUSED",
  FALSE_AGGREGATED_PASS_REFUSED: "FALSE_AGGREGATED_PASS_REFUSED",
  /** Wipe15 G35 edge: claimed PASS with measured total ≠ series sum. */
  FALSE_AGGREGATED_TOTAL_MISMATCH_REFUSED:
    "FALSE_AGGREGATED_TOTAL_MISMATCH_REFUSED",
  /** G36: claimed AGGREGATED PASS with currency/timezone ≠ measured aggregate dimensions. */
  FALSE_AGGREGATED_DIMENSION_MISMATCH_REFUSED:
    "FALSE_AGGREGATED_DIMENSION_MISMATCH_REFUSED",
} as const;

export type CurrencyTimezoneLiveClaimDecision = {
  code:
    | (typeof CurrencyTimezoneLiveOutcome)[keyof typeof CurrencyTimezoneLiveOutcome];
  reasons: string[];
  liveProviderWiring: "NOT_WIRED";
  externalEffects: "NONE";
  fixtureOnly: true;
  fixtureAcceptedNotVerified: true;
};

function currencyTimezoneHonesty() {
  return {
    liveProviderWiring: "NOT_WIRED" as const,
    externalEffects: "NONE" as const,
    fixtureOnly: true as const,
    fixtureAcceptedNotVerified: true as const,
  };
}

function liveClaimRefuse(
  code: CurrencyTimezoneLiveClaimDecision["code"],
  reasons: string[],
): CurrencyTimezoneLiveClaimDecision {
  const honesty = currencyTimezoneHonesty();
  return { code, reasons, ...honesty };
}

/**
 * Refuse live-VERIFIED / silent-sum / false aggregated PASS on T-X060 fixture path.
 */
export function evaluateCurrencyTimezoneLiveClaim(input: {
  claimLiveVerified?: boolean;
  requestLiveWire?: boolean;
  fixtureOnly?: boolean;
  liveWiring?: "NOT_WIRED" | "WIRED";
  claimLiveProviderSuccess?: boolean;
  claimFixtureAcceptedIsVerified?: boolean;
  /** Forbidden — must not invent a total across currency/timezone mismatch. */
  claimSilentSumOnMismatch?: boolean;
  /**
   * Claimed AGGREGATED PASS — only when measuredCode is AGGREGATED and
   * totalMinor is a finite number (G35).
   */
  claimedAggregatedPass?: boolean;
  measuredCode?: CurrencyTimezoneAggregateCode;
  totalMinor?: number | null;
  /** Measured sum from aggregateCurrencyTimezoneSeries — must match totalMinor for PASS. */
  expectedTotalMinor?: number;
  /** G36 — measured aggregate dimensions (from series). */
  measuredCurrency?: string;
  measuredReportingTimezone?: string;
  /** G36 — dimensions asserted on a false PASS claim. */
  claimedCurrency?: string;
  claimedReportingTimezone?: string;
}): CurrencyTimezoneLiveClaimDecision | null {
  const honesty = currencyTimezoneHonesty();
  if (input.claimFixtureAcceptedIsVerified === true) {
    return liveClaimRefuse(
      CurrencyTimezoneLiveOutcome.FIXTURE_ACCEPTED_AS_VERIFIED_REFUSED,
      [
        "FIXTURE_ACCEPTED_AS_VERIFIED_REFUSED — T-X060 ACCEPTED must not be equated to sandbox/prod VERIFIED",
        `fixtureAcceptedNotVerified=${honesty.fixtureAcceptedNotVerified}`,
      ],
    );
  }
  if (input.claimLiveProviderSuccess === true) {
    return liveClaimRefuse(
      CurrencyTimezoneLiveOutcome.LIVE_PROVIDER_SUCCESS_CLAIM_REFUSED,
      [
        "LIVE_PROVIDER_SUCCESS_CLAIM_REFUSED — fixture currency/timezone soak must not claim live provider SUCCESS (T-X060)",
        `liveProviderWiring=${honesty.liveProviderWiring} externalEffects=${honesty.externalEffects}`,
      ],
    );
  }
  if (input.claimLiveVerified === true || input.requestLiveWire === true) {
    return liveClaimRefuse(CurrencyTimezoneLiveOutcome.LIVE_WIRING_CLAIM_REFUSED, [
      "Live VERIFIED / live-wire refused on T-X060 fixture path — ACCEPTED≠VERIFIED",
      `liveProviderWiring=${honesty.liveProviderWiring}`,
    ]);
  }
  if (input.fixtureOnly === false || input.liveWiring === "WIRED") {
    return liveClaimRefuse(CurrencyTimezoneLiveOutcome.LIVE_WIRING_CLAIM_REFUSED, [
      "Non-fixture or claimed WIRED refused — T-X060 liveProviderWiring=NOT_WIRED",
      `liveProviderWiring=${honesty.liveProviderWiring} externalEffects=${honesty.externalEffects}`,
    ]);
  }
  if (input.claimSilentSumOnMismatch === true) {
    return liveClaimRefuse(
      CurrencyTimezoneLiveOutcome.SILENT_SUM_ON_MISMATCH_REFUSED,
      [
        "SILENT_SUM_ON_MISMATCH_REFUSED — heterogeneous currency/timezone must not silently sum (T-X060)",
        `totalMinor=null enforced on mismatch; externalEffects=${honesty.externalEffects}`,
      ],
    );
  }
  if (input.claimedAggregatedPass === true) {
    const code = input.measuredCode;
    const minor = input.totalMinor;
    if (
      code !== "AGGREGATED" ||
      minor === null ||
      minor === undefined ||
      !Number.isFinite(minor)
    ) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED,
        [
          "FALSE_AGGREGATED_PASS_REFUSED — claimed AGGREGATED PASS without measured AGGREGATED totalMinor (T-X060)",
          `measuredCode=${code ?? "unmeasured"} totalMinor=${minor ?? "unmeasured"} ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (!Number.isInteger(minor)) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED,
        [
          "FALSE_AGGREGATED_PASS_REFUSED — totalMinor must be integer minor units, not fractional (T-X060 G35 wipe15)",
          `totalMinor=${minor} ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (minor < 0) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED,
        [
          "FALSE_AGGREGATED_PASS_REFUSED — totalMinor must be non-negative integer minor units (T-X060 G39 wipe15)",
          `totalMinor=${minor} ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (Object.is(minor, -0)) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED,
        [
          "FALSE_AGGREGATED_PASS_REFUSED — totalMinor must not be signed zero (-0) (T-X060 G44 wipe15)",
          `totalMinor=-0 ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (!Number.isSafeInteger(minor)) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED,
        [
          "FALSE_AGGREGATED_PASS_REFUSED — totalMinor exceeds safe integer range (T-X060 G40 wipe15)",
          `totalMinor=${minor} ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (input.expectedTotalMinor === undefined) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED,
        [
          "FALSE_AGGREGATED_PASS_REFUSED — claimed AGGREGATED PASS without measured expectedTotalMinor (T-X060 G35 wipe15)",
          `totalMinor=${minor} expectedTotalMinor=unmeasured ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (
      !Number.isFinite(input.expectedTotalMinor) ||
      !Number.isInteger(input.expectedTotalMinor)
    ) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED,
        [
          "FALSE_AGGREGATED_PASS_REFUSED — expectedTotalMinor must be integer minor units, not fractional (T-X060 G35 wipe15)",
          `totalMinor=${minor} expectedTotalMinor=${input.expectedTotalMinor} ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (input.expectedTotalMinor < 0) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED,
        [
          "FALSE_AGGREGATED_PASS_REFUSED — expectedTotalMinor must be non-negative integer minor units (T-X060 G41 wipe15)",
          `totalMinor=${minor} expectedTotalMinor=${input.expectedTotalMinor} ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (Object.is(input.expectedTotalMinor, -0)) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED,
        [
          "FALSE_AGGREGATED_PASS_REFUSED — expectedTotalMinor must not be signed zero (-0) (T-X060 G44 wipe15)",
          `totalMinor=${minor} expectedTotalMinor=-0 ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (!Number.isSafeInteger(input.expectedTotalMinor)) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED,
        [
          "FALSE_AGGREGATED_PASS_REFUSED — expectedTotalMinor exceeds safe integer range (T-X060 G40 wipe15)",
          `totalMinor=${minor} expectedTotalMinor=${input.expectedTotalMinor} ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (minor !== input.expectedTotalMinor) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_TOTAL_MISMATCH_REFUSED,
        [
          "FALSE_AGGREGATED_TOTAL_MISMATCH_REFUSED — claimed AGGREGATED PASS while totalMinor ≠ measured series sum (T-X060 G35 edge)",
          `totalMinor=${minor} expectedTotalMinor=${input.expectedTotalMinor} ACCEPTED≠VERIFIED`,
        ],
      );
    }
    const measuredCurrency =
      input.measuredCurrency !== undefined
        ? normalizeCurrency(input.measuredCurrency)
        : undefined;
    const measuredTz =
      input.measuredReportingTimezone !== undefined
        ? normalizeTimezone(input.measuredReportingTimezone)
        : undefined;
    const claimedCurrency =
      input.claimedCurrency !== undefined
        ? normalizeCurrency(input.claimedCurrency)
        : undefined;
    const claimedTz =
      input.claimedReportingTimezone !== undefined
        ? normalizeTimezone(input.claimedReportingTimezone)
        : undefined;
    if (
      (claimedCurrency !== undefined && claimedCurrency === "") ||
      (claimedTz !== undefined && claimedTz === "") ||
      (measuredCurrency !== undefined && measuredCurrency === "") ||
      (measuredTz !== undefined && measuredTz === "")
    ) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED,
        [
          "FALSE_AGGREGATED_PASS_REFUSED — blank currency/timezone after normalize cannot support AGGREGATED PASS (T-X060 G42 wipe15)",
          `claimedCurrency=${claimedCurrency ?? "unset"} measuredCurrency=${measuredCurrency ?? "unset"} claimedReportingTimezone=${claimedTz ?? "unset"} measuredReportingTimezone=${measuredTz ?? "unset"} ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (
      claimedCurrency !== undefined &&
      measuredCurrency !== undefined &&
      claimedCurrency !== measuredCurrency
    ) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_DIMENSION_MISMATCH_REFUSED,
        [
          "FALSE_AGGREGATED_DIMENSION_MISMATCH_REFUSED — claimed currency ≠ measured aggregate currency (T-X060 G36)",
          `claimedCurrency=${claimedCurrency} measuredCurrency=${measuredCurrency} ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (
      claimedTz !== undefined &&
      measuredTz !== undefined &&
      claimedTz !== measuredTz
    ) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_DIMENSION_MISMATCH_REFUSED,
        [
          "FALSE_AGGREGATED_DIMENSION_MISMATCH_REFUSED — claimed reportingTimezone ≠ measured aggregate timezone (T-X060 G36)",
          `claimedReportingTimezone=${claimedTz} measuredReportingTimezone=${measuredTz} ACCEPTED≠VERIFIED`,
        ],
      );
    }
    if (
      (claimedCurrency !== undefined && measuredCurrency === undefined) ||
      (claimedTz !== undefined && measuredTz === undefined)
    ) {
      return liveClaimRefuse(
        CurrencyTimezoneLiveOutcome.FALSE_AGGREGATED_PASS_REFUSED,
        [
          "FALSE_AGGREGATED_PASS_REFUSED — claimed dimensions without measured currency/timezone (T-X060 G36)",
          `measuredCurrency=${measuredCurrency ?? "unmeasured"} measuredReportingTimezone=${measuredTz ?? "unmeasured"} ACCEPTED≠VERIFIED`,
        ],
      );
    }
  }
  return null;
}
