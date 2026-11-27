import { AppError } from "@/lib/utils/errors";

export type ReturnStatus =
  | "RETURN_REQUESTED"
  | "ELIGIBILITY_CHECK"
  | "EVIDENCE_COLLECTION"
  | "EVIDENCE_ASSESSMENT"
  | "TROUBLESHOOTING"
  | "EXCHANGE_OFFERED"
  | "CUSTOMER_DECISION"
  | "EXCHANGE_ACCEPTED"
  | "REFUND_REQUESTED"
  | "MANUAL_REVIEW"
  | "REJECTED"
  | "RESOLVED"
  | "CANCELLED"
  | "COMPLETED"
  | "ERROR_RECOVERY";

export type ReturnReason =
  | "damaged"
  | "defective"
  | "wrong_item"
  | "size_fit"
  | "not_working"
  | "compatibility"
  | "not_as_expected"
  | "changed_mind"
  | "other";

const ALLOWED_TRANSITIONS: Record<ReturnStatus, readonly ReturnStatus[]> = {
  RETURN_REQUESTED: [
    "ELIGIBILITY_CHECK",
    "REJECTED",
    "CANCELLED",
    "ERROR_RECOVERY",
  ],
  ELIGIBILITY_CHECK: [
    "EVIDENCE_COLLECTION",
    "TROUBLESHOOTING",
    "EXCHANGE_OFFERED",
    "CUSTOMER_DECISION",
    "MANUAL_REVIEW",
    "REJECTED",
    "CANCELLED",
  ],
  EVIDENCE_COLLECTION: [
    "EVIDENCE_ASSESSMENT",
    "MANUAL_REVIEW",
    "TROUBLESHOOTING",
    "EXCHANGE_OFFERED",
    "REFUND_REQUESTED",
    "CANCELLED",
  ],
  EVIDENCE_ASSESSMENT: [
    "TROUBLESHOOTING",
    "EXCHANGE_OFFERED",
    "CUSTOMER_DECISION",
    "MANUAL_REVIEW",
    "REFUND_REQUESTED",
    "REJECTED",
  ],
  TROUBLESHOOTING: [
    "RESOLVED",
    "EXCHANGE_OFFERED",
    "CUSTOMER_DECISION",
    "REFUND_REQUESTED",
    "MANUAL_REVIEW",
    "CANCELLED",
  ],
  EXCHANGE_OFFERED: [
    "CUSTOMER_DECISION",
    "EXCHANGE_ACCEPTED",
    "REFUND_REQUESTED",
    "MANUAL_REVIEW",
    "CANCELLED",
  ],
  CUSTOMER_DECISION: [
    "EXCHANGE_ACCEPTED",
    "REFUND_REQUESTED",
    "RESOLVED",
    "MANUAL_REVIEW",
    "CANCELLED",
  ],
  EXCHANGE_ACCEPTED: ["COMPLETED", "ERROR_RECOVERY"],
  REFUND_REQUESTED: ["COMPLETED", "MANUAL_REVIEW", "ERROR_RECOVERY"],
  MANUAL_REVIEW: [
    "EVIDENCE_COLLECTION",
    "EXCHANGE_OFFERED",
    "EXCHANGE_ACCEPTED",
    "REFUND_REQUESTED",
    "RESOLVED",
    "REJECTED",
    "COMPLETED",
  ],
  RESOLVED: ["COMPLETED"],
  REJECTED: [],
  CANCELLED: [],
  COMPLETED: [],
  ERROR_RECOVERY: [
    "ELIGIBILITY_CHECK",
    "MANUAL_REVIEW",
    "REFUND_REQUESTED",
    "CANCELLED",
  ],
};

export function canTransitionReturnStatus(
  from: ReturnStatus,
  to: ReturnStatus
): boolean {
  if (from === to) return true;
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertValidReturnTransition(
  from: ReturnStatus,
  to: ReturnStatus
): void {
  if (!canTransitionReturnStatus(from, to)) {
    throw new AppError(
      "STATE_TRANSITION_INVALID",
      `Return cannot transition from ${from} to ${to}.`
    );
  }
}

export function determineNextStepAfterEligibility(params: {
  reason: ReturnReason;
  requireEvidenceReasons: string[];
  enableTroubleshooting: boolean;
}): {
  initialActiveStatus: "EVIDENCE_COLLECTION" | "TROUBLESHOOTING" | "EXCHANGE_OFFERED";
  requiresEvidence: boolean;
  troubleshootingRecommended: boolean;
} {
  const requiresEvidence = params.requireEvidenceReasons.includes(params.reason);
  const troubleshootingRecommended =
    params.enableTroubleshooting &&
    (params.reason === "not_working" ||
      params.reason === "defective" ||
      params.reason === "compatibility" ||
      params.reason === "not_as_expected");

  if (requiresEvidence) {
    return {
      initialActiveStatus: "EVIDENCE_COLLECTION",
      requiresEvidence: true,
      troubleshootingRecommended,
    };
  }

  if (troubleshootingRecommended) {
    return {
      initialActiveStatus: "TROUBLESHOOTING",
      requiresEvidence: false,
      troubleshootingRecommended: true,
    };
  }

  return {
    initialActiveStatus: "EXCHANGE_OFFERED",
    requiresEvidence: false,
    troubleshootingRecommended: false,
  };
}

export function isTerminalReturnStatus(status: ReturnStatus): boolean {
  return (
    status === "COMPLETED" ||
    status === "REJECTED" ||
    status === "CANCELLED"
  );
}
