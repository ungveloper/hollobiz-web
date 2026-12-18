# STEP 06D-2 — approve learning proposals into approved knowledge

Platform root can now approve an open learning proposal from the `/admin/reviews` detail sheet. `learning_fact_v3` items are a staging envelope; approval turns each item into a real knowledge write:

- **new** comparison: a new `knowledge_entries` row (id derived from the item id) with revision 1, in the proposal's existing category or in a new learned category (`key = 'learned:' || md5(normalized name)`, revision 1, root level).
- **update** comparison with exactly one target: a new revision `base + 1` of that entry, written with CAS on the entry's current revision (the base the proposal saw).
- Title: the category name for new entries, the existing title for updates. Content: the item's evidence text. Attributes are not applied (`{}`).
- The approver confirms each item's minimum role (`public`/`staff`/`admin`/`owner`, the AI suggestion is preselected; uncertain items default to `owner`). A new category is as open as its most open approved item; each entry keeps its own role.
- Request and items become `approved`, request version + 1, one `approval_events` row per item (`decision='approve'`, `effective_role='platform_admin'`, `result_revision_no`), one `audit_events` row `review.proposal.approve` (metadata: counts, roles, from-status/version, `selfApproval`; never fact text). Self-approval is allowed and recorded.

All-or-nothing: every item is checked before the first write. Nothing is written when any item is:

- `not_approvable`: wrong format, `uncertain` fact, comparison kind other than new/update (duplicate, conflict, uncertain), or a new category paired with an update. These need 06D-3 (edit before approve) or a reject.
- `stale`: request version changed; existing category changed or inactive (or its ancestry); knowledge in the same category was approved after the proposal was created (`knowledge_changed`); a same-name category now exists; the update target changed; the text duplicates current approved knowledge.

Not included: edit before approve (06D-3), attribute/relation writes, owner/admin membership approval, deletes, new tables.

## SQL `knowledge-v1/24-review-approval.sql`

- New NOLOGIN `<id>_approve_exec` owns SECURITY DEFINER `approve_review_v1(text,uuid,bigint,uuid,uuid,jsonb)` (volatile, `row_security=on`, fixed search path). Only `<id>_conv_write` may execute. Column-level grants only, no DELETE/TRUNCATE/REFERENCES, 17 RLS policies (`review_approval_*`) limited to the tenant and to approve values. EXECUTE on the pure `learning_scope_keys_v1` and `learning_search_tokens_v1`, because writing items and revisions maintains existing expression indexes.
- Idempotency like 06D-1: same `requestId` → `already_done`, another key after approval → `closed`, a rejected proposal → `closed`; unique index `review_approval_once_idx` allows one approval per proposal. Tenant learning-mutation advisory lock, READ COMMITTED, request row `FOR UPDATE`.
- Duplicate-run guard (STOP when any object exists), tenant/inspector check, 06D-1 required, synthetic fixture rolled back (`P0612`) with before/after row counts.
- Fresh installs include it (`complete-new-install.mjs`); registry template regenerated.
- Rollback (only while no approval exists): drop function, policies, index, grants and role — rendered per tenant next to the apply file, outside the repo.

## Server and screen

- `approveConversationReview` (writer, read-committed write transaction): writer preflight, exact `prosrc` match, owner/ACL, role flags, exact column-grant set, policy count, both once-indexes, helper EXECUTE, then the RPC. Strict result parser.
- `POST /api/admin/review-approval`: same checks as the decision route (shared `admin-review-request.ts`), JSON ≤8192 bytes, ≤50 items, each `{itemId, minimumRole}`. Codes: `REVIEW_NOT_FOUND` 404, `REVIEW_ALREADY_DECIDED` 409, `REVIEW_VERSION_CHANGED` 409, `REVIEW_APPROVAL_STALE` 409 (+reason, itemId), `REVIEW_DECISION_TOO_LARGE` 413, `REVIEW_NOT_APPROVABLE` 422 (+reason, itemId), `REVIEW_DECISION_REJECTED` 422, `REVIEW_APPROVAL_UNAVAILABLE` 503.
- Detail sheet: per-item approval panel (new/update, category, content, 공개 범위 select with the AI suggestion and help text), "승인" → confirmation "승인 확정"; blocked items disable confirmation with the reason.

## Verification

- Mocked: 323/323 tests (new `review-approval-api.test.mjs`, view helpers +4, install counts), typecheck, lint, build.
- Real local PostgreSQL 16 (not Supabase): full fresh install including 24 PASS; 24 applied on top of an existing install PASS; rerun stops; rollback PASS then reapply PASS; concurrent approve/approve and approve/reject serialize (one approved, others `closed`/`not_found`); the actual server module passed every preflight and ran queue → detail → approve → replay → other key → queue.
- Real Supabase hollobiz-web: 24 applied PASS (fixture rolled back, 0 rows), function body md5 matches the repo.
- Screens checked with mocked API responses (desktop and mobile).
- Still required: apply 24 to cheongmac-ai (owner), then a live approve once real proposals exist.
