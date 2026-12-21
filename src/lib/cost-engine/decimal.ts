import type {
  AIProviderId,
  DocumentedZeroPricingEvidence,
  ZeroPricingField,
} from "@/lib/domain/types";
import type {
  BaselineError,
  ExactDecimalPrice,
} from "@/lib/cost-engine/types";

function isValidIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

const OFFICIAL_PRICING_HOSTS: Readonly<Record<AIProviderId, readonly string[]>> =
  {
    openai: ["developers.openai.com", "platform.openai.com"],
    anthropic: ["platform.claude.com", "claude.com"],
    "google-gemini": ["ai.google.dev", "aistudio.google.com"],
    mistral: ["docs.mistral.ai", "mistral.ai"],
    deepseek: ["api-docs.deepseek.com"],
    groq: ["console.groq.com", "groq.com"],
    together: ["docs.together.ai", "www.together.ai", "together.ai"],
  };

export function validateZeroPricingEvidence(
  providerId: AIProviderId,
  field: ZeroPricingField,
  evidence: readonly DocumentedZeroPricingEvidence[] | undefined,
): BaselineError | undefined {
  if (!evidence?.length) {
    return {
      code: "missing_zero_pricing_evidence",
      message: `A zero ${field} price requires documented provider evidence.`,
      providerId,
    };
  }

  const matching = evidence.filter(
    (item) =>
      item.providerId === providerId && item.appliesTo.includes(field),
  );

  if (matching.length !== 1) {
    return {
      code: "invalid_zero_pricing_evidence",
      message:
        "Zero-pricing evidence must be unique and apply to this provider and price field.",
      providerId,
    };
  }

  const item = matching[0];
  if (!item.description.trim()) {
    return {
      code: "invalid_zero_pricing_evidence",
      message: "Zero-pricing evidence requires a description.",
      providerId,
    };
  }

  if (
    item.effectiveAt !== "unavailable" &&
    !isValidIsoCalendarDate(item.effectiveAt)
  ) {
    return {
      code: "invalid_zero_pricing_evidence",
      message:
        "Zero-pricing evidence effectiveAt must be ISO-formatted or unavailable.",
      providerId,
    };
  }

  if (!isValidIsoCalendarDate(item.lastVerifiedAt)) {
    return {
      code: "invalid_zero_pricing_evidence",
      message:
        "Zero-pricing evidence lastVerifiedAt must use ISO 8601 format.",
      providerId,
    };
  }

  let url: URL;
  try {
    url = new URL(item.sourceUrl);
  } catch {
    return {
      code: "invalid_zero_pricing_evidence",
      message: "Zero-pricing evidence sourceUrl is malformed.",
      providerId,
    };
  }

  if (
    url.protocol !== "https:" ||
    !OFFICIAL_PRICING_HOSTS[providerId].includes(url.hostname.toLowerCase())
  ) {
    return {
      code: "invalid_zero_pricing_evidence",
      message:
        "Zero-pricing evidence must come from the relevant provider's official HTTPS pricing domain.",
      providerId,
    };
  }

  return undefined;
}

export function parseSupportedCataloguePrice(
  value: number | undefined,
  evidence: readonly DocumentedZeroPricingEvidence[] | undefined,
  providerId: AIProviderId,
  field: ZeroPricingField,
): ExactDecimalPrice | BaselineError {
  if (value === undefined) {
    return {
      code:
        field === "inputPerMillionTokens"
          ? "missing_input_price"
          : field === "outputPerMillionTokens"
            ? "missing_output_price"
            : "missing_input_price",
      message: `Missing price for ${field}.`,
      providerId,
    };
  }

  if (typeof value !== "number" || Number.isNaN(value)) {
    return {
      code:
        field === "inputPerMillionTokens"
          ? "malformed_input_price"
          : field === "outputPerMillionTokens"
            ? "malformed_output_price"
            : "malformed_input_price",
      message: `Malformed price for ${field}.`,
      providerId,
    };
  }

  if (!Number.isFinite(value)) {
    return {
      code:
        field === "inputPerMillionTokens"
          ? "non_finite_input_price"
          : field === "outputPerMillionTokens"
            ? "non_finite_output_price"
            : "non_finite_input_price",
      message: `Non-finite price for ${field}.`,
      providerId,
    };
  }

  if (value < 0) {
    return {
      code:
        field === "inputPerMillionTokens"
          ? "negative_input_price"
          : field === "outputPerMillionTokens"
            ? "negative_output_price"
            : "negative_input_price",
      message: `Negative price for ${field}.`,
      providerId,
    };
  }

  const decimal = value.toString();
  if (decimal.includes("e") || decimal.includes("E")) {
    return {
      code: "unsupported_price_precision",
      message: `Unsupported exponent price notation for ${field}: ${decimal}.`,
      providerId,
    };
  }

  const parts = decimal.split(".");
  const fraction = parts[1] ?? "";
  if (fraction.length > 4) {
    return {
      code: "unsupported_price_precision",
      message:
        `Unsupported price precision for ${field}: ${decimal}. ` +
        "Phase C1 supports at most four fractional decimal places.",
      providerId,
    };
  }

  if (value === 0) {
    const evidenceError = validateZeroPricingEvidence(
      providerId,
      field,
      evidence,
    );
    if (evidenceError) return evidenceError;
  }

  const digits = `${parts[0]}${fraction}`.replace(/^0+(?=\d)/, "");
  const numerator = BigInt(digits || "0");
  const denominator =
    BigInt(10) ** BigInt(fraction.length);

  return {
    numerator,
    denominator,
    decimalPlaces: fraction.length,
  };
}

export function roundUsdToCents(
  tokenCount: bigint,
  price: ExactDecimalPrice,
): bigint {
  const numerator =
    tokenCount * price.numerator * BigInt(100);
  const denominator =
    price.denominator * BigInt(1_000_000);

  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * BigInt(2) >= denominator
    ? quotient + BigInt(1)
    : quotient;
}

export function addCentAmounts(values: readonly bigint[]): bigint {
  return values.reduce(
    (total, value) => total + value,
    BigInt(0),
  );
}

export function formatUsdFromCents(cents: bigint): string {
  const negative = cents < BigInt(0);
  const absolute = negative ? -cents : cents;
  const dollars = absolute / BigInt(100);
  const centPart =
    (absolute % BigInt(100)).toString().padStart(2, "0");
  return `${negative ? "-" : ""}$${dollars}.${centPart}`;
}
