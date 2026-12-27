/**
 * Fixture proof for T-X068 — Thirty alerts one outage → grouped incident.
 * External effects: NONE. Live wiring NOT_WIRED.
 * Hillclimb: whitespace outageKey collapse, chronological alertIds,
 * uniqueSources, max severity, three-key separation.
 */

import { randomUUID } from "node:crypto";
import {
  AlertSeverity,
  SoakProofKind,
  createProbeAlert,
  groupAlertsIntoIncidents,
  type SoakProofRecord,
} from "@worksocial/domain";

/**
 * Complete expected proof set for T-X068 fixture ACCEPTED.
 */
export function proofThirtyAlertsOneOutageGrouped(
  nowIso: string,
): SoakProofRecord {
  const details: string[] = [];
  let passed = true;
  const baseMs = Date.parse(nowIso);

  const primaryOutage = "host:local-1";
  const secondaryOutage = "provider:fixture-crm";

  const primaryAlerts = Array.from({ length: 30 }, (_, i) =>
    createProbeAlert({
      alertId: `alert-primary-${String(i + 1).padStart(2, "0")}`,
      // Alternate padded keys — must still collapse to one incident.
      outageKey: i % 2 === 0 ? primaryOutage : `  ${primaryOutage} `,
      source: `probe-role-A19-${(i % 6) + 1}`,
      raisedAtIso: new Date(baseMs + i * 500).toISOString(),
      severity: i === 0 ? AlertSeverity.P0 : AlertSeverity.P1,
      message: `Fixture uptime/TLS probe failure ${i + 1}`,
    }),
  );

  const secondaryAlerts = [
    createProbeAlert({
      alertId: "alert-secondary-01",
      outageKey: secondaryOutage,
      source: "probe-crm-canary",
      raisedAtIso: new Date(baseMs + 20_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "Fixture CRM canary timeout",
    }),
  ];

  const tertiaryOutage = "capability:gsc-fetch";
  const tertiaryAlerts = [
    createProbeAlert({
      alertId: "alert-tertiary-01",
      outageKey: tertiaryOutage,
      source: "probe-gsc",
      raisedAtIso: new Date(baseMs + 25_000).toISOString(),
      severity: AlertSeverity.P3,
      message: "Fixture GSC fetch timeout",
    }),
  ];

  // Deliberately shuffle primary alerts so chronological alertIds cannot
  // pass via insertion-order preservation alone (Codex P2).
  const shuffledPrimary = [
    ...primaryAlerts.slice(10),
    ...primaryAlerts.slice(0, 5).reverse(),
    ...primaryAlerts.slice(5, 10),
  ];
  const allAlerts = [
    ...shuffledPrimary,
    ...secondaryAlerts,
    ...tertiaryAlerts,
  ];
  const incidents = groupAlertsIntoIncidents({
    alerts: allAlerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });

  if (incidents.length === 3) {
    details.push(
      `32 alerts → ${incidents.length} grouped incidents (not 32); whitespace outageKey collapsed`,
    );
  } else {
    passed = false;
    details.push(`Expected 3 incidents, got ${incidents.length}`);
  }

  const primary = incidents.find((i) => i.outageKey === primaryOutage);
  if (
    primary &&
    primary.alertCount === 30 &&
    primary.alertIds.length === 30 &&
    primary.alertIds.every((id, idx) => id === primaryAlerts[idx]!.alertId) &&
    primary.severity === AlertSeverity.P0 &&
    primary.uniqueSourceCount === 6 &&
    primary.uniqueSources.length === 6 &&
    primary.status === "open" &&
    primary.liveProviderWiring === "NOT_WIRED" &&
    primary.externalEffects === "NONE" &&
    primary.fixtureOnly === true &&
    primary.firstRaisedAtIso === primaryAlerts[0]!.raisedAtIso &&
    primary.lastRaisedAtIso === primaryAlerts[29]!.raisedAtIso
  ) {
    details.push(
      `outageKey=${primaryOutage} → 1 incident alertCount=30 severity=P0 uniqueSourceCount=6 chronological alertIds (shuffled input); liveProviderWiring=NOT_WIRED`,
    );
  } else {
    passed = false;
    details.push(`Primary grouping unexpectedly ${JSON.stringify(primary)}`);
  }

  const secondary = incidents.find((i) => i.outageKey === secondaryOutage);
  if (
    secondary &&
    secondary.alertCount === 1 &&
    secondary.severity === AlertSeverity.P2 &&
    secondary.liveProviderWiring === "NOT_WIRED"
  ) {
    details.push(
      `Distinct outageKey=${secondaryOutage} kept as separate incident alertCount=1`,
    );
  } else {
    passed = false;
    details.push(
      `Secondary grouping unexpectedly ${JSON.stringify(secondary)}`,
    );
  }

  const tertiary = incidents.find((i) => i.outageKey === tertiaryOutage);
  if (
    tertiary &&
    tertiary.alertCount === 1 &&
    tertiary.severity === AlertSeverity.P3 &&
    tertiary.liveProviderWiring === "NOT_WIRED"
  ) {
    details.push(
      `Third outageKey=${tertiaryOutage} kept separate (no silent cross-key merge)`,
    );
  } else {
    passed = false;
    details.push(`Tertiary grouping unexpectedly ${JSON.stringify(tertiary)}`);
  }

  // Negative control: ungrouped fan-out would equal alert count — must not.
  if (incidents.length < allAlerts.length) {
    details.push(
      "Incident count < alert count — no one-alert-one-incident fan-out",
    );
  } else {
    passed = false;
    details.push("Incident fan-out matched alert count (grouping failed)");
  }

  // J28 — ZWSP/BOM-wrapped outageKey must not bypass grouping into parallel incidents.
  const j28Key = "host:j28-edge";
  const j28Alerts = [
    createProbeAlert({
      alertId: "j28-a1",
      outageKey: `\u200b${j28Key}`,
      source: "probe-j28",
      raisedAtIso: new Date(baseMs + 30_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J28 ZWSP prefix",
    }),
    createProbeAlert({
      alertId: "j28-a2",
      outageKey: j28Key,
      source: "probe-j28",
      raisedAtIso: new Date(baseMs + 30_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J28 canonical",
    }),
    createProbeAlert({
      alertId: "j28-a3",
      outageKey: `${j28Key}\ufeff`,
      source: "probe-j28-2",
      raisedAtIso: new Date(baseMs + 31_000).toISOString(),
      severity: AlertSeverity.P0,
      message: "J28 BOM suffix",
    }),
  ];
  const j28Incidents = groupAlertsIntoIncidents({
    alerts: j28Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  const j28Grouped = j28Incidents.find((i) => i.outageKey === j28Key);
  if (
    j28Incidents.length === 1 &&
    j28Grouped &&
    j28Grouped.alertCount === 3 &&
    j28Grouped.severity === AlertSeverity.P0 &&
    j28Grouped.liveProviderWiring === "NOT_WIRED"
  ) {
    details.push(
      "J28: ZWSP/BOM-wrapped outageKey collapsed — no parallel-incident bypass",
    );
  } else {
    passed = false;
    details.push(`J28 grouping unexpectedly ${JSON.stringify(j28Incidents)}`);
  }

  const j29Canonical = secondaryOutage;
  const j29Alerts = [
    createProbeAlert({
      alertId: "j29-a1",
      outageKey: j29Canonical,
      source: "probe-j29",
      raisedAtIso: new Date(baseMs + 32_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J29 canonical",
    }),
    createProbeAlert({
      alertId: "j29-a2",
      outageKey: `provider:fix\u00adture-crm`,
      source: "probe-j29-2",
      raisedAtIso: new Date(baseMs + 32_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J29 soft-hyphen split",
    }),
  ];
  const j29Incidents = groupAlertsIntoIncidents({
    alerts: j29Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j29Incidents.length === 1 &&
    j29Incidents[0]!.outageKey === j29Canonical &&
    j29Incidents[0]!.alertCount === 2 &&
    j29Incidents[0]!.externalEffects === "NONE"
  ) {
    details.push(
      "J29: soft-hyphen outageKey collapsed — no phantom second incident",
    );
  } else {
    passed = false;
    details.push(`J29 grouping unexpectedly ${JSON.stringify(j29Incidents)}`);
  }

  const j30Key = "capability:booking-handoff";
  const j30Alerts = [
    createProbeAlert({
      alertId: "j30-a1",
      outageKey: `\u200e${j30Key}`,
      source: "probe-j30",
      raisedAtIso: new Date(baseMs + 33_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J30 LTR wrap",
    }),
    createProbeAlert({
      alertId: "j30-a2",
      outageKey: j30Key,
      source: "probe-j30",
      raisedAtIso: new Date(baseMs + 33_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J30 canonical",
    }),
  ];
  const j30Grouped = groupAlertsIntoIncidents({
    alerts: j30Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  const j30CaseSplit = groupAlertsIntoIncidents({
    alerts: [
      createProbeAlert({
        alertId: "j30-c1",
        outageKey: "host:edge-a",
        source: "probe-j30",
        raisedAtIso: new Date(baseMs + 34_000).toISOString(),
        severity: AlertSeverity.P3,
        message: "J30 lower",
      }),
      createProbeAlert({
        alertId: "j30-c2",
        outageKey: "HOST:EDGE-A",
        source: "probe-j30",
        raisedAtIso: new Date(baseMs + 34_500).toISOString(),
        severity: AlertSeverity.P3,
        message: "J30 upper",
      }),
    ],
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j30Grouped.length === 1 &&
    j30Grouped[0]!.outageKey === j30Key &&
    j30Grouped[0]!.alertCount === 2 &&
    j30CaseSplit.length === 2
  ) {
    details.push(
      "J30: bidi marks collapsed; case-mutated outageKeys stay separate",
    );
  } else {
    passed = false;
    details.push(
      `J30 grouping unexpectedly grouped=${JSON.stringify(j30Grouped)} case=${JSON.stringify(j30CaseSplit)}`,
    );
  }

  const j31Key = primaryOutage;
  const j31Split = `host:local\u2028-\u20291`;
  const j31Alerts = [
    createProbeAlert({
      alertId: "j31-a1",
      outageKey: j31Split,
      source: "probe-j31",
      raisedAtIso: new Date(baseMs + 35_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J31 line/para separators",
    }),
    createProbeAlert({
      alertId: "j31-a2",
      outageKey: j31Key,
      source: "probe-j31",
      raisedAtIso: new Date(baseMs + 35_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J31 canonical",
    }),
  ];
  const j31Incidents = groupAlertsIntoIncidents({
    alerts: j31Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j31Incidents.length === 1 &&
    j31Incidents[0]!.outageKey === j31Key &&
    j31Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J31: line/paragraph separator outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J31 grouping unexpectedly ${JSON.stringify(j31Incidents)}`);
  }

  const j32Key = tertiaryOutage;
  const j32Split = `capability:gsc\u2060-fetch`;
  const j32Alerts = [
    createProbeAlert({
      alertId: "j32-a1",
      outageKey: j32Split,
      source: "probe-j32",
      raisedAtIso: new Date(baseMs + 36_000).toISOString(),
      severity: AlertSeverity.P3,
      message: "J32 word joiner",
    }),
    createProbeAlert({
      alertId: "j32-a2",
      outageKey: j32Key,
      source: "probe-j32",
      raisedAtIso: new Date(baseMs + 36_500).toISOString(),
      severity: AlertSeverity.P2,
      message: "J32 canonical",
    }),
  ];
  const j32Incidents = groupAlertsIntoIncidents({
    alerts: j32Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j32Incidents.length === 1 &&
    j32Incidents[0]!.outageKey === j32Key &&
    j32Incidents[0]!.alertCount === 2 &&
    j32Incidents[0]!.liveProviderWiring === "NOT_WIRED"
  ) {
    details.push(
      "J32: word-joiner outageKey collapsed — no phantom third incident",
    );
  } else {
    passed = false;
    details.push(`J32 grouping unexpectedly ${JSON.stringify(j32Incidents)}`);
  }

  const j33Key = secondaryOutage;
  const j33Split = `provider:\u202ffix\u2007ture-crm`;
  const j33Alerts = [
    createProbeAlert({
      alertId: "j33-a1",
      outageKey: j33Split,
      source: "probe-j33",
      raisedAtIso: new Date(baseMs + 37_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J33 narrow/figure space",
    }),
    createProbeAlert({
      alertId: "j33-a2",
      outageKey: j33Key,
      source: "probe-j33",
      raisedAtIso: new Date(baseMs + 37_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J33 canonical",
    }),
  ];
  const j33Incidents = groupAlertsIntoIncidents({
    alerts: j33Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j33Incidents.length === 1 &&
    j33Incidents[0]!.outageKey === j33Key &&
    j33Incidents[0]!.alertCount === 2 &&
    j33Incidents[0]!.externalEffects === "NONE"
  ) {
    details.push(
      "J33: narrow/figure-space outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J33 grouping unexpectedly ${JSON.stringify(j33Incidents)}`);
  }

  const j34Key = primaryOutage;
  const j34Split = `host:\u2009local\u200a-1`;
  const j34Alerts = [
    createProbeAlert({
      alertId: "j34-a1",
      outageKey: j34Split,
      source: "probe-j34",
      raisedAtIso: new Date(baseMs + 38_000).toISOString(),
      severity: AlertSeverity.P3,
      message: "J34 thin/hair space",
    }),
    createProbeAlert({
      alertId: "j34-a2",
      outageKey: j34Key,
      source: "probe-j34",
      raisedAtIso: new Date(baseMs + 38_500).toISOString(),
      severity: AlertSeverity.P0,
      message: "J34 canonical",
    }),
  ];
  const j34Incidents = groupAlertsIntoIncidents({
    alerts: j34Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j34Incidents.length === 1 &&
    j34Incidents[0]!.outageKey === j34Key &&
    j34Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J34: thin/hair-space outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J34 grouping unexpectedly ${JSON.stringify(j34Incidents)}`);
  }

  const j35Key = tertiaryOutage;
  const j35Split = `capability:\u2002gsc\u2003-fetch`;
  const j35Alerts = [
    createProbeAlert({
      alertId: "j35-a1",
      outageKey: j35Split,
      source: "probe-j35",
      raisedAtIso: new Date(baseMs + 39_000).toISOString(),
      severity: AlertSeverity.P3,
      message: "J35 en/em space",
    }),
    createProbeAlert({
      alertId: "j35-a2",
      outageKey: j35Key,
      source: "probe-j35",
      raisedAtIso: new Date(baseMs + 39_500).toISOString(),
      severity: AlertSeverity.P2,
      message: "J35 canonical",
    }),
  ];
  const j35Incidents = groupAlertsIntoIncidents({
    alerts: j35Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j35Incidents.length === 1 &&
    j35Incidents[0]!.outageKey === j35Key &&
    j35Incidents[0]!.alertCount === 2
  ) {
    details.push("J35: en/em-space outageKey collapsed — no split incident");
  } else {
    passed = false;
    details.push(`J35 grouping unexpectedly ${JSON.stringify(j35Incidents)}`);
  }

  const j36Key = secondaryOutage;
  const j36Split = `provider:\u2005fix\u2008ture-crm`;
  const j36Alerts = [
    createProbeAlert({
      alertId: "j36-a1",
      outageKey: j36Split,
      source: "probe-j36",
      raisedAtIso: new Date(baseMs + 40_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J36 four-per-em/punctuation space",
    }),
    createProbeAlert({
      alertId: "j36-a2",
      outageKey: j36Key,
      source: "probe-j36",
      raisedAtIso: new Date(baseMs + 40_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J36 canonical",
    }),
  ];
  const j36Incidents = groupAlertsIntoIncidents({
    alerts: j36Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j36Incidents.length === 1 &&
    j36Incidents[0]!.outageKey === j36Key &&
    j36Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J36: four-per-em/punctuation-space outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J36 grouping unexpectedly ${JSON.stringify(j36Incidents)}`);
  }

  const j37Key = primaryOutage;
  const j37Split = `host:lo\u2063cal\u2064-1`;
  const j37Alerts = [
    createProbeAlert({
      alertId: "j37-a1",
      outageKey: j37Split,
      source: "probe-j37",
      raisedAtIso: new Date(baseMs + 41_000).toISOString(),
      severity: AlertSeverity.P3,
      message: "J37 invisible math separator",
    }),
    createProbeAlert({
      alertId: "j37-a2",
      outageKey: j37Key,
      source: "probe-j37",
      raisedAtIso: new Date(baseMs + 41_500).toISOString(),
      severity: AlertSeverity.P0,
      message: "J37 canonical",
    }),
  ];
  const j37Incidents = groupAlertsIntoIncidents({
    alerts: j37Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j37Incidents.length === 1 &&
    j37Incidents[0]!.outageKey === j37Key &&
    j37Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J37: invisible-math-operator outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J37 grouping unexpectedly ${JSON.stringify(j37Incidents)}`);
  }

  const j38Key = primaryOutage;
  const j38Split = `host:local\u000b-1`;
  const j38Alerts = [
    createProbeAlert({
      alertId: "j38-a1",
      outageKey: j38Split,
      source: "probe-j38",
      raisedAtIso: new Date(baseMs + 42_000).toISOString(),
      severity: AlertSeverity.P3,
      message: "J38 vertical tab",
    }),
    createProbeAlert({
      alertId: "j38-a2",
      outageKey: j38Key,
      source: "probe-j38",
      raisedAtIso: new Date(baseMs + 42_500).toISOString(),
      severity: AlertSeverity.P0,
      message: "J38 canonical",
    }),
  ];
  const j38Incidents = groupAlertsIntoIncidents({
    alerts: j38Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j38Incidents.length === 1 &&
    j38Incidents[0]!.outageKey === j38Key &&
    j38Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J38: control-char outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J38 grouping unexpectedly ${JSON.stringify(j38Incidents)}`);
  }

  const j39Key = secondaryOutage;
  const j39Split = `provider:\u2000fix\u2001ture-crm`;
  const j39Alerts = [
    createProbeAlert({
      alertId: "j39-a1",
      outageKey: j39Split,
      source: "probe-j39",
      raisedAtIso: new Date(baseMs + 43_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J39 en/em-quad space",
    }),
    createProbeAlert({
      alertId: "j39-a2",
      outageKey: j39Key,
      source: "probe-j39",
      raisedAtIso: new Date(baseMs + 43_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J39 canonical",
    }),
  ];
  const j39Incidents = groupAlertsIntoIncidents({
    alerts: j39Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j39Incidents.length === 1 &&
    j39Incidents[0]!.outageKey === j39Key &&
    j39Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J39: en-quad/em-quad/three-per-em outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J39 grouping unexpectedly ${JSON.stringify(j39Incidents)}`);
  }

  const j40Key = tertiaryOutage;
  const j40Split = `capability:\u1680gsc\u180e-fetch`;
  const j40Alerts = [
    createProbeAlert({
      alertId: "j40-a1",
      outageKey: j40Split,
      source: "probe-j40",
      raisedAtIso: new Date(baseMs + 44_000).toISOString(),
      severity: AlertSeverity.P3,
      message: "J40 ogham/MVS",
    }),
    createProbeAlert({
      alertId: "j40-a2",
      outageKey: j40Key,
      source: "probe-j40",
      raisedAtIso: new Date(baseMs + 44_500).toISOString(),
      severity: AlertSeverity.P2,
      message: "J40 canonical",
    }),
  ];
  const j40Incidents = groupAlertsIntoIncidents({
    alerts: j40Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j40Incidents.length === 1 &&
    j40Incidents[0]!.outageKey === j40Key &&
    j40Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J40: ogham/MVS/function-application outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J40 grouping unexpectedly ${JSON.stringify(j40Incidents)}`);
  }

  const j41Key = primaryOutage;
  const j41Split = `host:\u202elocal\u202c-1`;
  const j41Alerts = [
    createProbeAlert({
      alertId: "j41-a1",
      outageKey: j41Split,
      source: "probe-j41",
      raisedAtIso: new Date(baseMs + 45_000).toISOString(),
      severity: AlertSeverity.P3,
      message: "J41 bidi override",
    }),
    createProbeAlert({
      alertId: "j41-a2",
      outageKey: j41Key,
      source: "probe-j41",
      raisedAtIso: new Date(baseMs + 45_500).toISOString(),
      severity: AlertSeverity.P0,
      message: "J41 canonical",
    }),
  ];
  const j41Incidents = groupAlertsIntoIncidents({
    alerts: j41Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j41Incidents.length === 1 &&
    j41Incidents[0]!.outageKey === j41Key &&
    j41Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J41: bidi embedding/override outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J41 grouping unexpectedly ${JSON.stringify(j41Incidents)}`);
  }

  const j42Key = secondaryOutage;
  const j42Split = `provider:\u2066fix\u2069ture-crm`;
  const j42Alerts = [
    createProbeAlert({
      alertId: "j42-a1",
      outageKey: j42Split,
      source: "probe-j42",
      raisedAtIso: new Date(baseMs + 46_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J42 bidi isolate",
    }),
    createProbeAlert({
      alertId: "j42-a2",
      outageKey: j42Key,
      source: "probe-j42",
      raisedAtIso: new Date(baseMs + 46_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J42 canonical",
    }),
  ];
  const j42Incidents = groupAlertsIntoIncidents({
    alerts: j42Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j42Incidents.length === 1 &&
    j42Incidents[0]!.outageKey === j42Key &&
    j42Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J42: bidi-isolate outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J42 grouping unexpectedly ${JSON.stringify(j42Incidents)}`);
  }

  const j43Key = primaryOutage;
  const j43Split = `host:\u206alocal\u206b-1`;
  const j43Alerts = [
    createProbeAlert({
      alertId: "j43-a1",
      outageKey: j43Split,
      source: "probe-j43",
      raisedAtIso: new Date(baseMs + 47_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J43 bidi format",
    }),
    createProbeAlert({
      alertId: "j43-a2",
      outageKey: j43Key,
      source: "probe-j43",
      raisedAtIso: new Date(baseMs + 47_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J43 canonical",
    }),
  ];
  const j43Incidents = groupAlertsIntoIncidents({
    alerts: j43Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j43Incidents.length === 1 &&
    j43Incidents[0]!.outageKey === j43Key &&
    j43Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J43: bidi format-character outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J43 grouping unexpectedly ${JSON.stringify(j43Incidents)}`);
  }

  const j44Key = "capability:gsc-fetch";
  const j44Split = `capability:\u115fgsc\u1160-fetch`;
  const j44Alerts = [
    createProbeAlert({
      alertId: "j44-a1",
      outageKey: j44Split,
      source: "probe-j44",
      raisedAtIso: new Date(baseMs + 48_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J44 hangul filler",
    }),
    createProbeAlert({
      alertId: "j44-a2",
      outageKey: j44Key,
      source: "probe-j44",
      raisedAtIso: new Date(baseMs + 48_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J44 canonical",
    }),
  ];
  const j44Incidents = groupAlertsIntoIncidents({
    alerts: j44Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j44Incidents.length === 1 &&
    j44Incidents[0]!.outageKey === j44Key &&
    j44Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J44: hangul-filler outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J44 grouping unexpectedly ${JSON.stringify(j44Incidents)}`);
  }

  const j45Key = primaryOutage;
  const j45Split = `\u206a ${j45Key} `;
  const j45Alerts = [
    createProbeAlert({
      alertId: "j45-a1",
      outageKey: j45Split,
      source: "probe-j45",
      raisedAtIso: new Date(baseMs + 49_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J45 masked whitespace",
    }),
    createProbeAlert({
      alertId: "j45-a2",
      outageKey: j45Key,
      source: "probe-j45",
      raisedAtIso: new Date(baseMs + 49_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J45 canonical",
    }),
  ];
  const j45Incidents = groupAlertsIntoIncidents({
    alerts: j45Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j45Incidents.length === 1 &&
    j45Incidents[0]!.outageKey === j45Key &&
    j45Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J45: post-strip re-trim outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J45 grouping unexpectedly ${JSON.stringify(j45Incidents)}`);
  }

  const j46Key = "provider:fixture-crm";
  const j46Split = `provider:\u180bfix\u180cture-crm`;
  const j46Alerts = [
    createProbeAlert({
      alertId: "j46-a1",
      outageKey: j46Split,
      source: "probe-j46",
      raisedAtIso: new Date(baseMs + 50_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J46 Mongolian FVS",
    }),
    createProbeAlert({
      alertId: "j46-a2",
      outageKey: j46Key,
      source: "probe-j46",
      raisedAtIso: new Date(baseMs + 50_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J46 canonical",
    }),
  ];
  const j46Incidents = groupAlertsIntoIncidents({
    alerts: j46Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j46Incidents.length === 1 &&
    j46Incidents[0]!.outageKey === j46Key &&
    j46Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J46: Mongolian variation-selector outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J46 grouping unexpectedly ${JSON.stringify(j46Incidents)}`);
  }

  const j47Key = primaryOutage;
  const j47Split = `host:\u034flocal\u061c-1`;
  const j47Alerts = [
    createProbeAlert({
      alertId: "j47-a1",
      outageKey: j47Split,
      source: "probe-j47",
      raisedAtIso: new Date(baseMs + 51_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J47 CGJ/ALM",
    }),
    createProbeAlert({
      alertId: "j47-a2",
      outageKey: j47Key,
      source: "probe-j47",
      raisedAtIso: new Date(baseMs + 51_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J47 canonical",
    }),
  ];
  const j47Incidents = groupAlertsIntoIncidents({
    alerts: j47Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j47Incidents.length === 1 &&
    j47Incidents[0]!.outageKey === j47Key &&
    j47Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J47: CGJ/Arabic-letter-mark outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J47 grouping unexpectedly ${JSON.stringify(j47Incidents)}`);
  }

  const j48Key = "provider:fixture-crm";
  const j48Split = `provider:\ufe00fix\ufe0fture-crm`;
  const j48Alerts = [
    createProbeAlert({
      alertId: "j48-a1",
      outageKey: j48Split,
      source: "probe-j48",
      raisedAtIso: new Date(baseMs + 52_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J48 VS",
    }),
    createProbeAlert({
      alertId: "j48-a2",
      outageKey: j48Key,
      source: "probe-j48",
      raisedAtIso: new Date(baseMs + 52_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J48 canonical",
    }),
  ];
  const j48Incidents = groupAlertsIntoIncidents({
    alerts: j48Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j48Incidents.length === 1 &&
    j48Incidents[0]!.outageKey === j48Key &&
    j48Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J48: variation-selector outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J48 grouping unexpectedly ${JSON.stringify(j48Incidents)}`);
  }

  const j49Key = primaryOutage;
  const j49Split = `host:\ufff9local\ufffb-1`;
  const j49Alerts = [
    createProbeAlert({
      alertId: "j49-a1",
      outageKey: j49Split,
      source: "probe-j49",
      raisedAtIso: new Date(baseMs + 53_000).toISOString(),
      severity: AlertSeverity.P2,
      message: "J49 ILA",
    }),
    createProbeAlert({
      alertId: "j49-a2",
      outageKey: j49Key,
      source: "probe-j49",
      raisedAtIso: new Date(baseMs + 53_500).toISOString(),
      severity: AlertSeverity.P1,
      message: "J49 canonical",
    }),
  ];
  const j49Incidents = groupAlertsIntoIncidents({
    alerts: j49Alerts,
    incidentIdForOutageKey: (k) => `inc-${k.replace(/[^a-z0-9-]/gi, "-")}`,
  });
  if (
    j49Incidents.length === 1 &&
    j49Incidents[0]!.outageKey === j49Key &&
    j49Incidents[0]!.alertCount === 2
  ) {
    details.push(
      "J49: interlinear-annotation outageKey collapsed — no split incident",
    );
  } else {
    passed = false;
    details.push(`J49 grouping unexpectedly ${JSON.stringify(j49Incidents)}`);
  }

  details.push(
    "liveProviderSuccessClaimed=false liveProviderWiring=NOT_WIRED externalEffects=NONE",
  );

  return {
    proofId: `proof-alert-group-${randomUUID()}`,
    kind: SoakProofKind.THIRTY_ALERTS_ONE_OUTAGE_GROUPED,
    passed,
    details,
    applyAttemptCount: 1,
    operationId: `op-tx068-${randomUUID().slice(0, 8)}`,
    createdAtIso: nowIso,
    fixtureOnly: true,
  };
}
