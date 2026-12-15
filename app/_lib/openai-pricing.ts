import "server-only";

// Standard, global, short-context text rates checked 2026-12-11.
// https://developers.openai.com/api/docs/pricing
// Integer nano-USD per token = USD per million tokens * 1000.
export const OPENAI_PRICING_VERSION = "2026-12-11-standard";
const rates = {
  "gpt-6.2-astra": [8000, 400, 10000, 20000, 40000],
  "gpt-6.2-sol": [2000, 100, 2500, 5000, 10000],
  "gpt-6.1-terra": [1000, 50, 1250, 2500, 5000],
  "gpt-6-luna": [100, 10, 125, 250, 500],
} as const;

type UnavailableReason = "UNKNOWN_MODEL" | "UNSUPPORTED_TIER" | "INVALID_USAGE" | "LONG_CONTEXT" | "MISSING_CACHE_DETAILS";
function unavailable(reason: UnavailableReason) {
  return { status: "unavailable" as const, reason };
}
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}
function tokens(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

// Use the actual provider model and tier, never the requested model as fallback.
// This is a list-price estimate, not a bill. Reservation uses a separate conservative bound below.
export function estimateOpenAIResponseCost(model: unknown, tier: unknown, rawUsage: unknown) {
  if (typeof model !== "string" || !Object.hasOwn(rates, model)) return unavailable("UNKNOWN_MODEL");
  if (tier !== "default") return unavailable("UNSUPPORTED_TIER");
  const usage = record(rawUsage);
  const input = usage?.input_tokens;
  const output = usage?.output_tokens;
  const total = usage?.total_tokens;
  if (!tokens(input) || !tokens(output) || !tokens(total) || input + output !== total) return unavailable("INVALID_USAGE");
  if (input > 272_000) return unavailable("LONG_CONTEXT");
  const details = record(usage?.input_tokens_details);
  const cached = details?.cached_tokens;
  const written = details?.cache_write_tokens;
  if (!tokens(cached) || !tokens(written)) return unavailable("MISSING_CACHE_DETAILS");
  if (cached > input || written > input - cached) return unavailable("INVALID_USAGE");
  const writes = record(details?.cache_write_tokens_details);
  const write30 = writes?.ttl_30m_tokens ?? (written === 0 ? 0 : undefined);
  const write12 = writes?.ttl_12h_tokens ?? (written === 0 ? 0 : undefined);
  if (!tokens(write30) || !tokens(write12)) return unavailable("MISSING_CACHE_DETAILS");
  if (write30 + write12 !== written) return unavailable("INVALID_USAGE");
  const reasoning = record(usage?.output_tokens_details)?.reasoning_tokens;
  if (reasoning !== undefined && reasoning !== null && (!tokens(reasoning) || reasoning > output)) return unavailable("INVALID_USAGE");
  const ordinary = input - cached - written;
  const [inputRate, cachedRate, write30Rate, write12Rate, outputRate] = rates[model as keyof typeof rates];
  const amounts = [ordinary * inputRate, cached * cachedRate, write30 * write30Rate, write12 * write12Rate, output * outputRate];
  const estimatedNanoUsd = amounts.reduce((sum, value) => sum + value, 0);
  if (!amounts.every(Number.isSafeInteger) || !Number.isSafeInteger(estimatedNanoUsd)) return unavailable("INVALID_USAGE");
  const estimatedUsd = `${Math.floor(estimatedNanoUsd / 1_000_000_000)}.${String(estimatedNanoUsd % 1_000_000_000).padStart(9, "0")}`;
  return {
    status: "estimated" as const,
    currency: "USD" as const,
    pricingVersion: OPENAI_PRICING_VERSION,
    model,
    serviceTier: tier,
    estimatedNanoUsd,
    estimatedUsd,
    tokens: { input, ordinaryInput: ordinary, cachedInput: cached, cacheWrite30m: write30, cacheWrite12h: write12, output, reasoning: reasoning ?? null, total },
    nanoUsdPerToken: { input: inputRate, cachedInput: cachedRate, cacheWrite30m: write30Rate, cacheWrite12h: write12Rate, output: outputRate },
  };
}

// The full documented input ceiling is intentionally used instead of an unverified
// byte-to-token approximation or a second provider call. For the two models
// without a separately documented input maximum, use the entire context window.
// 2026-12-15: double BOTH the largest cache/input rate and output rate, including
// long-context pricing; model pages sometimes specify a smaller output uplift.
// This is a conservative list-price reservation for this text-only endpoint,
// not a guarantee of the provider invoice or future rates. No tools are enabled.
const inputCeilings = {
  "gpt-6.2-astra": 922_000,
  "gpt-6.2-sol": 922_000,
  "gpt-6.1-terra": 1_050_000,
  "gpt-6-luna": 1_050_000,
} as const;
export const ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS = 1024;

export function estimateAdminRequestReservation(model: string): number | null {
  if (!Object.hasOwn(rates, model)) return null;
  const key = model as keyof typeof rates;
  const [input, cached, write30, write12, output] = rates[key];
  const amount = inputCeilings[key] * 2 * Math.max(input, cached, write30, write12)
    + ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS * 2 * output;
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}
