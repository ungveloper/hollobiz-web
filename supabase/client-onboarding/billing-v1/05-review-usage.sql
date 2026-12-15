-- Read-only check in EACH project's SQL Editor after a real AI request.
-- No prompts, responses, credentials, or actor IDs are selected.
select request_id, client_id, request_mode, requested_model, provider_model,
       service_tier, provider_response_id is not null as has_provider_response_id,
       status, cost_status, input_tokens, output_tokens, total_tokens,
       estimated_nano_usd, estimated_nano_usd::numeric / 1000000000 as estimated_usd,
       pricing_version, cost_snapshot is not null as has_cost_snapshot,
       cost_reason, started_at, finished_at
from ai_billing.requests
order by started_at desc, request_id desc
limit 20;
