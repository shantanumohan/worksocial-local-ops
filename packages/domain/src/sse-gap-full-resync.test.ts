import { describe, expect, it } from "vitest";
import {
  applySseFullStateResync,
  createSseUiCursor,
  evaluateSseEventAfterOffline,
  markSseUiOffline,
} from "./sse-gap-full-resync.js";

describe("SSE gap after offline UI (T-X062)", () => {
  it("applies contiguous events incrementally while online", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 10,
      stateDigest: "digest-seq-10",
    });
    const d1 = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 11, payloadId: "e11" },
      reconnecting: false,
    });
    expect(d1.code).toBe("INCREMENTAL_APPLY");
    expect(d1.allowedIncremental).toBe(true);
    expect(d1.fullStateResyncRequired).toBe(false);
    expect(d1.cursor.lastAppliedSeq).toBe(11);
    expect(d1.externalEffects).toBe("NONE");
    expect(d1.liveProviderWiring).toBe("NOT_WIRED");
    expect(d1.chatgptAdsAccess).toBe("ACCESS_BLOCKED");
    expect(d1.liveProviderSuccessClaimed).toBe(false);
    cursor = d1.cursor;

    const d2 = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 12, payloadId: "e12" },
      reconnecting: false,
    });
    expect(d2.code).toBe("INCREMENTAL_APPLY");
    expect(d2.cursor.lastAppliedSeq).toBe(12);
    expect(d2.liveProviderWiring).toBe("NOT_WIRED");
  });

  it("refuses incremental catch-up on SSE gap and records minResyncThroughSeq", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 10,
      stateDigest: "digest-seq-10",
    });
    cursor = markSseUiOffline(cursor);
    expect(cursor.offline).toBe(true);

    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 15, payloadId: "e15" },
      reconnecting: true,
    });
    expect(gap.code).toBe("SSE_GAP_FULL_RESYNC_REQUIRED");
    expect(gap.allowedIncremental).toBe(false);
    expect(gap.fullStateResyncRequired).toBe(true);
    expect(gap.cursor.lastAppliedSeq).toBe(10);
    expect(gap.cursor.minResyncThroughSeq).toBe(15);
    expect(gap.cursor.offline).toBe(false);
    expect(gap.externalEffects).toBe("NONE");
    expect(gap.liveProviderWiring).toBe("NOT_WIRED");
  });

  it("rejects snapshot that does not cover the detected gap", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 10,
      stateDigest: "digest-seq-10",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 15, payloadId: "e15" },
      reconnecting: true,
    });
    expect(gap.cursor.minResyncThroughSeq).toBe(15);

    const insufficient = applySseFullStateResync({
      cursor: gap.cursor,
      snapshot: {
        revision: 41,
        coversThroughSeq: 14,
        entityCount: 6,
        stateDigest: "digest-snap-partial",
      },
    });
    expect(insufficient.code).toBe("SNAPSHOT_INSUFFICIENT_COVERAGE");
    expect(insufficient.fullStateResyncRequired).toBe(true);
    expect(insufficient.cursor.minResyncThroughSeq).toBe(15);
    expect(insufficient.cursor.stateDigest).toBe("digest-seq-10");
    expect(insufficient.liveProviderWiring).toBe("NOT_WIRED");
  });

  it("applies covering snapshot, replaces stateDigest, then resumes incremental", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 10,
      stateDigest: "digest-seq-10",
    });
    cursor = markSseUiOffline(cursor);

    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 15, payloadId: "e15" },
      reconnecting: true,
    });
    expect(gap.fullStateResyncRequired).toBe(true);

    const resync = applySseFullStateResync({
      cursor: gap.cursor,
      snapshot: {
        revision: 42,
        coversThroughSeq: 15,
        entityCount: 7,
        stateDigest: "digest-snap-42",
      },
    });
    expect(resync.code).toBe("FULL_STATE_RESYNC");
    expect(resync.fullStateResyncRequired).toBe(false);
    expect(resync.cursor.lastAppliedSeq).toBe(15);
    expect(resync.cursor.lastSnapshotRevision).toBe(42);
    expect(resync.cursor.minResyncThroughSeq).toBeNull();
    expect(resync.cursor.stateDigest).toBe("digest-snap-42");
    expect(resync.cursor.stateDigest).not.toBe("digest-seq-10");
    expect(resync.externalEffects).toBe("NONE");
    expect(resync.liveProviderWiring).toBe("NOT_WIRED");

    const next = evaluateSseEventAfterOffline({
      cursor: resync.cursor,
      event: { seq: 16, payloadId: "e16" },
      reconnecting: false,
    });
    expect(next.code).toBe("INCREMENTAL_APPLY");
    expect(next.cursor.lastAppliedSeq).toBe(16);
  });

  it("ignores stale/duplicate seq and refuses still-offline apply", () => {
    const cursor = markSseUiOffline(
      createSseUiCursor({ lastAppliedSeq: 10, stateDigest: "digest-seq-10" }),
    );
    const still = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 11, payloadId: "e11" },
      reconnecting: false,
    });
    expect(still.code).toBe("STILL_OFFLINE");
    expect(still.liveProviderWiring).toBe("NOT_WIRED");

    const online = createSseUiCursor({
      lastAppliedSeq: 10,
      stateDigest: "digest-seq-10",
    });
    const stale = evaluateSseEventAfterOffline({
      cursor: online,
      event: { seq: 9, payloadId: "e9" },
      reconnecting: false,
    });
    expect(stale.code).toBe("IGNORE_STALE");
    expect(stale.liveProviderWiring).toBe("NOT_WIRED");
  });

  it("requires full-state resync for online gap without prior offline mark", () => {
    const cursor = createSseUiCursor({
      lastAppliedSeq: 20,
      stateDigest: "digest-seq-20",
    });
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 25, payloadId: "e25" },
      reconnecting: false,
    });
    expect(gap.code).toBe("SSE_GAP_FULL_RESYNC_REQUIRED");
    expect(gap.allowedIncremental).toBe(false);
    expect(gap.cursor.lastAppliedSeq).toBe(20);
    expect(gap.cursor.minResyncThroughSeq).toBe(25);
    expect(gap.cursor.stateDigest).toBe("digest-seq-20");
    expect(gap.externalEffects).toBe("NONE");
    expect(gap.liveProviderWiring).toBe("NOT_WIRED");
  });

  it("blocks contiguous apply while outstanding gap pending (no invent)", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 10,
      stateDigest: "digest-seq-10",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 15, payloadId: "e15" },
      reconnecting: true,
    });
    expect(gap.cursor.minResyncThroughSeq).toBe(15);

    const blocked = evaluateSseEventAfterOffline({
      cursor: gap.cursor,
      event: { seq: 11, payloadId: "e11-invent" },
      reconnecting: false,
    });
    expect(blocked.code).toBe("SSE_GAP_FULL_RESYNC_REQUIRED");
    expect(blocked.allowedIncremental).toBe(false);
    expect(blocked.cursor.lastAppliedSeq).toBe(10);
    expect(blocked.cursor.minResyncThroughSeq).toBe(15);
    expect(blocked.cursor.stateDigest).toBe("digest-seq-10");
    expect(blocked.liveProviderWiring).toBe("NOT_WIRED");
  });

  it("F34 raises minResyncThroughSeq when a larger gap arrives while pending", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 10,
      stateDigest: "digest-seq-10",
    });
    cursor = markSseUiOffline(cursor);
    const first = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 15, payloadId: "e15" },
      reconnecting: true,
    });
    expect(first.cursor.minResyncThroughSeq).toBe(15);

    const raised = evaluateSseEventAfterOffline({
      cursor: first.cursor,
      event: { seq: 22, payloadId: "e22" },
      reconnecting: false,
    });
    expect(raised.code).toBe("SSE_GAP_FULL_RESYNC_REQUIRED");
    expect(raised.cursor.minResyncThroughSeq).toBe(22);
    expect(raised.cursor.lastAppliedSeq).toBe(10);
  });

  it("F35 accepts snapshot at exact minResyncThroughSeq boundary", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 7,
      stateDigest: "digest-seq-7",
    });
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 13, payloadId: "e13" },
      reconnecting: false,
    });
    expect(gap.cursor.minResyncThroughSeq).toBe(13);

    const exact = applySseFullStateResync({
      cursor: gap.cursor,
      snapshot: {
        revision: 3,
        coversThroughSeq: 13,
        entityCount: 2,
        stateDigest: "digest-snap-13",
      },
    });
    expect(exact.code).toBe("FULL_STATE_RESYNC");
    expect(exact.cursor.lastAppliedSeq).toBe(13);
    expect(exact.cursor.minResyncThroughSeq).toBeNull();
    expect(exact.fullStateResyncRequired).toBe(false);

    const resume = evaluateSseEventAfterOffline({
      cursor: exact.cursor,
      event: { seq: 14, payloadId: "e14" },
      reconnecting: false,
    });
    expect(resume.code).toBe("INCREMENTAL_APPLY");
    expect(resume.cursor.lastAppliedSeq).toBe(14);
    expect(resume.cursor.minResyncThroughSeq).toBeNull();
  });

  it("accepts snapshot covering beyond minResyncThroughSeq", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 10,
      stateDigest: "digest-seq-10",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 15, payloadId: "e15" },
      reconnecting: true,
    });

    const beyond = applySseFullStateResync({
      cursor: gap.cursor,
      snapshot: {
        revision: 99,
        coversThroughSeq: 20,
        entityCount: 9,
        stateDigest: "  digest-snap-beyond-20  ",
      },
    });
    expect(beyond.code).toBe("FULL_STATE_RESYNC");
    expect(beyond.cursor.lastAppliedSeq).toBe(20);
    expect(beyond.cursor.minResyncThroughSeq).toBeNull();
    expect(beyond.cursor.stateDigest).toBe("digest-snap-beyond-20");
    expect(beyond.liveProviderWiring).toBe("NOT_WIRED");
  });

  it("F38 refuses seq=0 while gap pending without clearing minResyncThroughSeq", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 8,
      stateDigest: "digest-seq-8",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 12, payloadId: "e-gap-12" },
      reconnecting: true,
    });
    const zero = evaluateSseEventAfterOffline({
      cursor: gap.cursor,
      event: { seq: 0, payloadId: "e-zero" },
      reconnecting: false,
    });
    expect(zero.code).toBe("INVALID_SEQ");
    expect(zero.fullStateResyncRequired).toBe(true);
    expect(zero.cursor.lastAppliedSeq).toBe(8);
    expect(zero.cursor.minResyncThroughSeq).toBe(12);
    expect(zero.liveProviderWiring).toBe("NOT_WIRED");
  });

  it("F39 refuses fractional seq while gap pending", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 8,
      stateDigest: "digest-seq-8",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 12, payloadId: "e-gap-12" },
      reconnecting: true,
    });
    const frac = evaluateSseEventAfterOffline({
      cursor: gap.cursor,
      event: { seq: 1.5, payloadId: "e-frac" },
      reconnecting: false,
    });
    expect(frac.code).toBe("INVALID_SEQ");
    expect(frac.allowedIncremental).toBe(false);
    expect(frac.fullStateResyncRequired).toBe(true);
    expect(frac.cursor.minResyncThroughSeq).toBe(12);
    expect(frac.cursor.lastAppliedSeq).toBe(8);
  });

  it("F40 refuses NaN seq while gap pending", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 8,
      stateDigest: "digest-seq-8",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 12, payloadId: "e-gap-12" },
      reconnecting: true,
    });
    const nan = evaluateSseEventAfterOffline({
      cursor: gap.cursor,
      event: { seq: Number.NaN, payloadId: "e-nan" },
      reconnecting: false,
    });
    expect(nan.code).toBe("INVALID_SEQ");
    expect(nan.allowedIncremental).toBe(false);
    expect(nan.fullStateResyncRequired).toBe(true);
    expect(nan.cursor.minResyncThroughSeq).toBe(12);
    expect(nan.cursor.lastAppliedSeq).toBe(8);
    expect(nan.liveProviderWiring).toBe("NOT_WIRED");
    expect(nan.externalEffects).toBe("NONE");
  });

  it("F41 refuses +Infinity seq while gap pending", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 8,
      stateDigest: "digest-seq-8",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 12, payloadId: "e-gap-12" },
      reconnecting: true,
    });
    const inf = evaluateSseEventAfterOffline({
      cursor: gap.cursor,
      event: { seq: Number.POSITIVE_INFINITY, payloadId: "e-inf" },
      reconnecting: false,
    });
    expect(inf.code).toBe("INVALID_SEQ");
    expect(inf.allowedIncremental).toBe(false);
    expect(inf.fullStateResyncRequired).toBe(true);
    expect(inf.cursor.minResyncThroughSeq).toBe(12);
    expect(inf.cursor.lastAppliedSeq).toBe(8);
    expect(inf.liveProviderWiring).toBe("NOT_WIRED");
  });

  it("F42 refuses -Infinity seq while gap pending", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 8,
      stateDigest: "digest-seq-8",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 12, payloadId: "e-gap-12" },
      reconnecting: true,
    });
    const negInf = evaluateSseEventAfterOffline({
      cursor: gap.cursor,
      event: { seq: Number.NEGATIVE_INFINITY, payloadId: "e-neg-inf" },
      reconnecting: false,
    });
    expect(negInf.code).toBe("INVALID_SEQ");
    expect(negInf.fullStateResyncRequired).toBe(true);
    expect(negInf.cursor.minResyncThroughSeq).toBe(12);
    expect(negInf.cursor.lastAppliedSeq).toBe(8);
    expect(negInf.liveProviderWiring).toBe("NOT_WIRED");
  });

  it("F43 refuses NaN coversThroughSeq while gap pending without clearing floor", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 8,
      stateDigest: "digest-seq-8",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 12, payloadId: "e-gap-12" },
      reconnecting: true,
    });
    expect(gap.cursor.minResyncThroughSeq).toBe(12);

    const nanCover = applySseFullStateResync({
      cursor: gap.cursor,
      snapshot: {
        revision: 7,
        coversThroughSeq: Number.NaN,
        entityCount: 3,
        stateDigest: "digest-snap-nan-cover",
      },
    });
    expect(nanCover.code).toBe("SNAPSHOT_INSUFFICIENT_COVERAGE");
    expect(nanCover.allowedIncremental).toBe(false);
    expect(nanCover.fullStateResyncRequired).toBe(true);
    expect(nanCover.cursor.lastAppliedSeq).toBe(8);
    expect(nanCover.cursor.minResyncThroughSeq).toBe(12);
    expect(nanCover.cursor.stateDigest).toBe("digest-seq-8");
    expect(nanCover.liveProviderWiring).toBe("NOT_WIRED");
    expect(nanCover.externalEffects).toBe("NONE");
    expect(nanCover.chatgptAdsAccess).toBe("ACCESS_BLOCKED");
    expect(nanCover.liveProviderSuccessClaimed).toBe(false);
  });

  it("F44 refuses +Infinity coversThroughSeq while gap pending without clearing floor", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 8,
      stateDigest: "digest-seq-8",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 12, payloadId: "e-gap-12" },
      reconnecting: true,
    });
    expect(gap.cursor.minResyncThroughSeq).toBe(12);

    const infCover = applySseFullStateResync({
      cursor: gap.cursor,
      snapshot: {
        revision: 8,
        coversThroughSeq: Number.POSITIVE_INFINITY,
        entityCount: 3,
        stateDigest: "digest-snap-inf-cover",
      },
    });
    expect(infCover.code).toBe("SNAPSHOT_INSUFFICIENT_COVERAGE");
    expect(infCover.allowedIncremental).toBe(false);
    expect(infCover.fullStateResyncRequired).toBe(true);
    expect(infCover.cursor.lastAppliedSeq).toBe(8);
    expect(infCover.cursor.minResyncThroughSeq).toBe(12);
    expect(infCover.cursor.stateDigest).toBe("digest-seq-8");
    expect(infCover.liveProviderWiring).toBe("NOT_WIRED");
    expect(infCover.externalEffects).toBe("NONE");
    expect(infCover.chatgptAdsAccess).toBe("ACCESS_BLOCKED");
    expect(infCover.liveProviderSuccessClaimed).toBe(false);
  });

  it("F45 refuses -Infinity coversThroughSeq while gap pending without clearing floor", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 8,
      stateDigest: "digest-seq-8",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 12, payloadId: "e-gap-12" },
      reconnecting: true,
    });
    expect(gap.cursor.minResyncThroughSeq).toBe(12);

    const negInfCover = applySseFullStateResync({
      cursor: gap.cursor,
      snapshot: {
        revision: 9,
        coversThroughSeq: Number.NEGATIVE_INFINITY,
        entityCount: 3,
        stateDigest: "digest-snap-neg-inf-cover",
      },
    });
    expect(negInfCover.code).toBe("SNAPSHOT_INSUFFICIENT_COVERAGE");
    expect(negInfCover.allowedIncremental).toBe(false);
    expect(negInfCover.fullStateResyncRequired).toBe(true);
    expect(negInfCover.cursor.lastAppliedSeq).toBe(8);
    expect(negInfCover.cursor.minResyncThroughSeq).toBe(12);
    expect(negInfCover.cursor.stateDigest).toBe("digest-seq-8");
    expect(negInfCover.liveProviderWiring).toBe("NOT_WIRED");
    expect(negInfCover.externalEffects).toBe("NONE");
    expect(negInfCover.chatgptAdsAccess).toBe("ACCESS_BLOCKED");
    expect(negInfCover.liveProviderSuccessClaimed).toBe(false);
  });

  it("F46 refuses fractional coversThroughSeq while gap pending without clearing floor", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 8,
      stateDigest: "digest-seq-8",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 12, payloadId: "e-gap-12" },
      reconnecting: true,
    });
    expect(gap.cursor.minResyncThroughSeq).toBe(12);

    const fracCover = applySseFullStateResync({
      cursor: gap.cursor,
      snapshot: {
        revision: 10,
        coversThroughSeq: 12.5,
        entityCount: 3,
        stateDigest: "digest-snap-frac-cover",
      },
    });
    expect(fracCover.code).toBe("SNAPSHOT_INSUFFICIENT_COVERAGE");
    expect(fracCover.allowedIncremental).toBe(false);
    expect(fracCover.fullStateResyncRequired).toBe(true);
    expect(fracCover.cursor.lastAppliedSeq).toBe(8);
    expect(fracCover.cursor.minResyncThroughSeq).toBe(12);
    expect(fracCover.cursor.stateDigest).toBe("digest-seq-8");
    expect(fracCover.liveProviderWiring).toBe("NOT_WIRED");
    expect(fracCover.externalEffects).toBe("NONE");
    expect(fracCover.chatgptAdsAccess).toBe("ACCESS_BLOCKED");
    expect(fracCover.liveProviderSuccessClaimed).toBe(false);
  });

  it("F37 refuses negative seq without mutating cursor", () => {
    const cursor = createSseUiCursor({
      lastAppliedSeq: 5,
      stateDigest: "digest-seq-5",
    });
    const neg = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: -3, payloadId: "e-neg" },
      reconnecting: false,
    });
    expect(neg.code).toBe("INVALID_SEQ");
    expect(neg.cursor.lastAppliedSeq).toBe(5);
    expect(neg.cursor.stateDigest).toBe("digest-seq-5");
    expect(neg.liveProviderWiring).toBe("NOT_WIRED");
  });

  it("refuses invalid seq and blank/whitespace snapshot digests", () => {
    const cursor = createSseUiCursor({
      lastAppliedSeq: 10,
      stateDigest: "digest-seq-10",
    });
    for (const seq of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const bad = evaluateSseEventAfterOffline({
        cursor,
        event: { seq, payloadId: "bad" },
        reconnecting: false,
      });
      expect(bad.code).toBe("INVALID_SEQ");
      expect(bad.allowedIncremental).toBe(false);
      expect(bad.liveProviderWiring).toBe("NOT_WIRED");
      expect(bad.externalEffects).toBe("NONE");
      expect(bad.chatgptAdsAccess).toBe("ACCESS_BLOCKED");
    }

    const blank = applySseFullStateResync({
      cursor,
      snapshot: {
        revision: 1,
        coversThroughSeq: 10,
        entityCount: 1,
        stateDigest: "   ",
      },
    });
    expect(blank.code).toBe("SNAPSHOT_INSUFFICIENT_COVERAGE");
    expect(blank.liveProviderWiring).toBe("NOT_WIRED");
    expect(blank.chatgptAdsAccess).toBe("ACCESS_BLOCKED");
  });

  it("IGNORE_STALE leaves minResyncThroughSeq set after a gap", () => {
    let cursor = createSseUiCursor({
      lastAppliedSeq: 20,
      stateDigest: "digest-seq-20",
    });
    cursor = markSseUiOffline(cursor);
    const gap = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 25, payloadId: "e25" },
      reconnecting: true,
    });
    expect(gap.cursor.minResyncThroughSeq).toBe(25);

    const stale = evaluateSseEventAfterOffline({
      cursor: gap.cursor,
      event: { seq: 18, payloadId: "e18-dup" },
      reconnecting: false,
    });
    expect(stale.code).toBe("IGNORE_STALE");
    expect(stale.cursor.minResyncThroughSeq).toBe(25);
    expect(stale.fullStateResyncRequired).toBe(true);
    expect(stale.liveProviderSuccessClaimed).toBe(false);
  });

  it("refuses live VERIFIED and live SSE wire claims", () => {
    const cursor = createSseUiCursor({
      lastAppliedSeq: 10,
      stateDigest: "digest-seq-10",
    });
    const verified = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 11, payloadId: "e11" },
      reconnecting: false,
      claimLiveVerified: true,
    });
    expect(verified.code).toBe("LIVE_SSE_CLAIM_REFUSED");
    expect(verified.allowedIncremental).toBe(false);
    expect(verified.liveProviderWiring).toBe("NOT_WIRED");
    expect(verified.chatgptAdsAccess).toBe("ACCESS_BLOCKED");

    const wire = evaluateSseEventAfterOffline({
      cursor,
      event: { seq: 11, payloadId: "e11" },
      reconnecting: false,
      requestLiveSseWire: true,
    });
    expect(wire.code).toBe("LIVE_SSE_CLAIM_REFUSED");
    expect(wire.externalEffects).toBe("NONE");

    const snapWire = applySseFullStateResync({
      cursor,
      snapshot: {
        revision: 1,
        coversThroughSeq: 10,
        entityCount: 1,
        stateDigest: "digest-ok",
      },
      requestLiveSseWire: true,
    });
    expect(snapWire.code).toBe("LIVE_SSE_CLAIM_REFUSED");
    expect(snapWire.cursor.stateDigest).toBe("digest-seq-10");
  });

  it("refuses regressive snapshot below lastAppliedSeq", () => {
    const cursor = createSseUiCursor({
      lastAppliedSeq: 20,
      stateDigest: "digest-seq-20",
    });
    const regressive = applySseFullStateResync({
      cursor,
      snapshot: {
        revision: 2,
        coversThroughSeq: 15,
        entityCount: 3,
        stateDigest: "digest-old",
      },
    });
    expect(regressive.code).toBe("IGNORE_STALE");
    expect(regressive.fullStateResyncRequired).toBe(true);
    expect(regressive.cursor.lastAppliedSeq).toBe(20);
    expect(regressive.cursor.stateDigest).toBe("digest-seq-20");
    expect(regressive.chatgptAdsAccess).toBe("ACCESS_BLOCKED");
  });
});
