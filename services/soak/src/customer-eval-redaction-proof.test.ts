import { describe, expect, it } from "vitest";
import { proofCustomerDataEvalRedactionBlocks } from "./customer-eval-redaction-proof.js";

describe("proofCustomerDataEvalRedactionBlocks", () => {
  it("retip N133: proof bundle passes ON_TIP 8c9ea2f1 (T-X072)", () => {
    const proof = proofCustomerDataEvalRedactionBlocks(
      "2026-12-26T21:28:00.000Z",
    );
    expect(proof.passed, proof.details.join(" | ")).toBe(true);
    expect(proof.fixtureOnly).toBe(true);
    expect(proof.applyAttemptCount).toBe(1);
    expect(proof.details.at(-1)).toMatch(/externalEffects=NONE/);
  });
});
