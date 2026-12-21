import type { C4EvidenceFreshnessPolicy } from "@/lib/cost-engine/c4/types";

/** Maximum age accepted by C4 for checked-in evidence. Callers may choose a stricter age only. */
const C4_MAX_VERIFICATION_AGE_DAYS = 30;

export function captureTrustedC4FreshnessAge(policy: C4EvidenceFreshnessPolicy): number | undefined {
  try {
    const age = policy?.verificationMaxAgeDays;
    return Number.isSafeInteger(age) && age >= 0 && age <= C4_MAX_VERIFICATION_AGE_DAYS ? age : undefined;
  } catch {
    return undefined;
  }
}
