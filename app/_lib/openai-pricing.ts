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
// This is a list-price estimate, not a bill, and is not used for budget enforcement.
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
