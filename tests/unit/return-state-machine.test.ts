import { describe, expect, it } from "vitest";
import {
  assertValidReturnTransition,
  canTransitionReturnStatus,
  determineNextStepAfterEligibility,
} from "@/features/returns/state-machine";

describe("return state machine", () => {
  it("routes damaged claims to EVIDENCE_COLLECTION first", () => {
    const plan = determineNextStepAfterEligibility({
      reason: "damaged",
      requireEvidenceReasons: ["damaged", "defective", "wrong_item"],
      enableTroubleshooting: true,
    });
    expect(plan.initialActiveStatus).toBe("EVIDENCE_COLLECTION");
    expect(plan.requiresEvidence).toBe(true);
  });

  it("routes not_working claims to TROUBLESHOOTING when evidence not required", () => {
    const plan = determineNextStepAfterEligibility({
      reason: "not_working",
      requireEvidenceReasons: ["damaged", "defective", "wrong_item"],
      enableTroubleshooting: true,
    });
    expect(plan.initialActiveStatus).toBe("TROUBLESHOOTING");
    expect(plan.troubleshootingRecommended).toBe(true);
  });

  it("routes size_fit claims directly to EXCHANGE_OFFERED", () => {
    const plan = determineNextStepAfterEligibility({
      reason: "size_fit",
      requireEvidenceReasons: ["damaged", "defective", "wrong_item"],
      enableTroubleshooting: true,
    });
    expect(plan.initialActiveStatus).toBe("EXCHANGE_OFFERED");
  });

  it("rejects invalid terminal transitions", () => {
    expect(canTransitionReturnStatus("COMPLETED", "REFUND_REQUESTED")).toBe(
      false
    );
    expect(() =>
      assertValidReturnTransition("COMPLETED", "REFUND_REQUESTED")
    ).toThrow(/cannot transition/i);
  });
});
