import type {
  AIProviderId,
} from "@/lib/domain/types";
import type {
  DowngradeModelMetadataRecord,
  DowngradeModelMetadataRegistry,
  EvidenceFreshnessPolicy,
  C2Warning,
  C2Error,
} from "@/lib/cost-engine/c2/types";
import {
  isoDateToOrdinal,
  isValidIsoCalendarDate,
  validateFreshnessPolicy,
} from "@/lib/cost-engine/c2/evidence";

export interface ModelMetadataResolution {
  status: "resolved" | "missing";
  metadata?: DowngradeModelMetadataRecord;
  warnings: readonly C2Warning[];
  error?: C2Error;
}

export function resolveModelMetadata(
  registry: DowngradeModelMetadataRegistry,
  providerId: AIProviderId,
  modelId: string,
  asOfDate: string,
  freshnessPolicy: EvidenceFreshnessPolicy,
): ModelMetadataResolution {
  if (!isValidIsoCalendarDate(asOfDate)) {
    return {
      status: "missing",
      warnings: [],
      error: {
        code: "invalid_as_of_date",
        message: "asOfDate must be a valid ISO calendar date.",
      },
    };
  }
  const policyError = validateFreshnessPolicy(freshnessPolicy);
  if (policyError) {
    return { status: "missing", warnings: [], error: policyError };
  }

  let metadata: DowngradeModelMetadataRecord | undefined;
  try {
    metadata = registry.getMetadata(providerId, modelId);
  } catch {
    return {
      status: "missing",
      warnings: [],
      error: {
        code: "invalid_evidence_record",
        message: "Model metadata registry access failed.",
        providerId,
        modelId,
      },
    };
  }

  if (!metadata) {
    return {
      status: "missing",
      warnings: [{
        code: "model_metadata_missing",
        message: "Verified model version and output-limit metadata is missing.",
        providerId,
        modelId,
      }],
    };
  }

  if (
    metadata.providerId !== providerId ||
    metadata.modelId !== modelId ||
    !metadata.modelVersion.trim() ||
    !Number.isSafeInteger(metadata.contextWindowTokens) ||
    metadata.contextWindowTokens <= 0 ||
    !Number.isSafeInteger(metadata.maxOutputTokens) ||
    metadata.maxOutputTokens <= 0 ||
    !metadata.metadataSourceUrl.trim() ||
    !metadata.reviewer.trim() ||
    !isValidIsoCalendarDate(metadata.verificationDate)
  ) {
    return {
      status: "missing",
      warnings: [{
        code: "model_metadata_missing",
        message: "Model metadata is incomplete or inconsistent.",
        providerId,
        modelId,
      }],
    };
  }

  let metadataSourceUrl: URL;
  try {
    metadataSourceUrl = new URL(metadata.metadataSourceUrl);
  } catch {
    return {
      status: "missing",
      warnings: [],
      error: {
        code: "invalid_evidence_record",
        message: "Model metadata sourceUrl is malformed.",
        providerId,
        modelId,
      },
    };
  }
  if (metadataSourceUrl.protocol !== "https:") {
    return {
      status: "missing",
      warnings: [],
      error: {
        code: "invalid_evidence_record",
        message: "Model metadata sourceUrl must use HTTPS.",
        providerId,
        modelId,
      },
    };
  }

  const asOfOrdinal = isoDateToOrdinal(asOfDate)!;
  const verificationOrdinal =
    isoDateToOrdinal(metadata.verificationDate)!;
  if (verificationOrdinal > asOfOrdinal) {
    return {
      status: "missing",
      warnings: [],
      error: {
        code: "invalid_evidence_record",
        message: "Model metadata verification date is future relative to asOfDate.",
        providerId,
        modelId,
      },
    };
  }

  const warnings: C2Warning[] = [];
  if (
    asOfOrdinal - verificationOrdinal >
    freshnessPolicy.verificationMaxAgeDays
  ) {
    warnings.push({
      code: "metadata_verification_age_unclassified",
      message:
        "Model metadata verification age exceeds the evidence verification policy; eligibility is not affected.",
      providerId,
      modelId,
      modelVersion: metadata.modelVersion,
    });
  }

  return { status: "resolved", metadata, warnings };
}
