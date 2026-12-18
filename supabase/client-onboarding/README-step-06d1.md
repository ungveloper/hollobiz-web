# STEP 06D-1 — reject learning proposals, mark overflow originals handled

Platform root can now, from the `/admin/reviews` detail sheet:

- **반려 (proposal)**: closes one open proposal (`draft`/`pending`/`conflict`) as a whole. Request and all its items become `rejected`, the request version goes up by one (CAS on the version shown), one `approval_events` row per item (`decision='reject'`, `effective_role='platform_admin'`, optional reason ≤500 chars) and one `audit_events` row (`review.proposal.reject`; metadata has counts and from-status only, never the reason text). Approved knowledge is not touched.
- **처리 완료 (overflow)**: records `audit_events` `review.overflow.resolve` for the marker. The original message is never changed or deleted. The queue moves to `read_review_queue_v2`, which hides handled markers; detail still reads them.

Not included: approve (06D-2), edit before approve (06D-3), owner/admin membership decisions, deletes, new tables (the installation inspector requires exactly 15 `ai_knowledge` tables, so no resolution table was added).

## SQL `knowledge-v1/23-review-decision.sql`

- New NOLOGIN `<id>_decide_exec` owns SECURITY DEFINER `decide_review_v1(text,text,uuid,bigint,uuid,uuid,text)` (volatile, `row_security=on`, fixed search path). Only `<id>_conv_write` may execute. Column-level grants only, no DELETE/TRUNCATE, 8 RLS policies limited to the tenant and to reject/resolve values. EXECUTE on the pure `learning_scope_keys_v1` is needed because updating `change_items` maintains the existing pending-scope expression indexes.
- `<id>_review_exec` gains SELECT on five `audit_events` columns (resolve rows only, by policy) and owns `read_review_queue_v2`. `read_review_queue_v1` stays granted so the old server keeps working until this code is merged.
- Idempotency: the browser sends a `requestId` per decision attempt and reuses it on retry. Same key → `already_done`; another key after a decision → `closed`; unique index `review_decision_once_idx` allows one decision per proposal or marker. Calls run under the tenant learning-mutation advisory lock and need READ COMMITTED.
- Duplicate-run guard (STOP when any object exists), tenant/inspector check, previous-step check, synthetic fixture rolled back (`P0611`) with before/after row counts across conversation, review, audit, knowledge and billing tables.
- Fresh installs include it (`complete-new-install.mjs`); registry template regenerated.

## Server

- `decideConversationReview` (writer, read-committed write transaction): existing writer preflight, then exact `prosrc` match, owner/ACL, column-grant allowlist, policy count and unique index check before calling the RPC. Strict result parser.
- `POST /api/admin/review-decision`: same-origin, JSON ≤4096 bytes, root session (actor from the session only), runtime gate and root rechecks as in the detail API. After the RPC call the outcome is reported even if the request is aborted. Codes: `REVIEW_NOT_FOUND` 404, `REVIEW_VERSION_CHANGED` 409, `REVIEW_ALREADY_DECIDED` 409, `REVIEW_DECISION_TOO_LARGE` 413, `REVIEW_DECISION_REJECTED` 422, `REVIEW_DECISION_UNAVAILABLE` 503.
- Queue reader now calls v2 and accepts the new audit grant for `<id>_review_exec`.

## Verification

- Mocked: 306/306 tests (new `review-decision-api.test.mjs` 16, view helpers +4, install counts), typecheck, lint, build.
- Real local PostgreSQL 16 (not Supabase): full fresh install + 05B-2 writer login + this step; 23 applied on top of a fresh install without it; rerun stops; three concurrent rejects with different keys serialize (one `rejected`, two `closed`); the actual server module (`client-conversation-writer.ts`, unmodified, TLS replaced by a local socket) passed every preflight and ran queue → reject → replay → resolve → queue v2 → detail.
- Screens checked with mocked API responses (confirmation panel, desktop and mobile).
- Still required on real Supabase: apply 23 to hollobiz-web and cheongmac-ai, then a live reject/resolve check once review data exists.
