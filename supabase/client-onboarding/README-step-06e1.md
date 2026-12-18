# STEP 06E-1 — history of decided reviews

Platform root can now look back at reviews that were already handled. On `/admin/reviews` a new "보기" toggle switches between "처리 대기" (the queue from 06C/06D) and "처리 이력":

- **List** (per client and kind, 20 per page, newest decision first, keyset cursor on decision time and record ID): decision time (KST), result (승인됨 / 반려됨 / 처리 완료), who decided ("나" or "다른 관리자 (short ID)"), item count or source ID. No raw text in the list.
- **Detail** (right Sheet, read only): source message, reject reason, approval summary (edited items, self approval, new categories), and per item the stored AI proposal, the revision before it (updates), the approved revision with its minimum role, and the entry's current state at read time ("현재 적용 중", "이후 변경됨 (현재 N번째 버전)", "보관됨", "비활성"). Overflow history shows the handled source text.

Nothing in this step changes knowledge, reviews, markers or billing.

## SQL `knowledge-v1/26-review-history.sql`

- New NOLOGIN role `<id>_history_exec` owning `read_review_history_v1(text,text,timestamptz,uuid,integer)` and `read_review_history_detail_v1(text,text,uuid)` (SECURITY DEFINER, STABLE, `row_security=on`, fixed search_path). Only `<id>_conv_write` may execute; no public/API role EXECUTE.
- 7 SELECT-only policies `review_history_read` that expose only decided records: success audit rows of the three review actions, approved/rejected requests and items, platform-admin approve/reject events, the source user message of a decided request or an overflow marker, and knowledge entries/revisions. 53 column grants, no table-level grant, no INSERT/UPDATE/DELETE.
- Partial index `review_history_idx` on audit_events for the three actions.
- The approved revision is found from the approval itself (deterministic entry ID for new entries, compared entries for updates, same revision number, approver, approval time and source message), never by matching text. If it cannot be identified the item says `missing` / `ambiguous` instead of guessing.
- Limits: list 1–50 rows, detail ≤50 items, snapshots ≤192 KiB, response ≤256 KiB (`too_large`).
- Duplicate-run guard, 06D prerequisite check, writer-safety check, synthetic fixture decided through the real `approve_review_v2` / `decide_review_v1` and rolled back (`P0614`) with before/after row counts. Fixture texts carry a random token and list checks are relative to the fixture IDs, so the step also runs on a database that already holds decisions.
- Fresh installs include it; registry template regenerated.
- Rollback (rendered per tenant outside the repo): drops the two functions, 7 policies, index, grants and role. Deploy a server without 06E-1 first.

## Server and screen

- `readConversationReviewHistory` / `readConversationReviewHistoryDetail` check the boundary before every call (exact function bodies, owner, flags, ACL, role flags, exact column set, 7 policies, valid index) and parse rows strictly (exact keys, keyset strictly decreasing, unique IDs).
- `POST /api/admin/review-history` and `POST /api/admin/review-history-detail`: platform root only, same runtime lock and client gates as the queue. Errors: `REVIEW_HISTORY_UNAVAILABLE` (503), `REVIEW_HISTORY_NOT_FOUND` (404), `REVIEW_DETAIL_TOO_LARGE` (413).

## Verification

- Mocked: 343/343 tests, typecheck, lint, build.
- Real local PostgreSQL 16: fresh install including 26 PASS (separate cluster); 26 on top of 25 PASS; rerun stops; rollback on a database with decisions then reapply PASS; actual server module: approve new, approve with edit, reject with reason, resolve overflow → list paging, details, open review not found, writer direct table read denied, foreign tenant invalid, extra grant → boundary invalid.
- Real Supabase hollobiz-web: 26 applied PASS, both function body md5 match the repo, no public EXECUTE, 0 persistent rows, no new security advisor finding.
- Screens checked with mocked API responses (desktop and mobile).
- Still required: apply 26 to cheongmac-ai (owner), live history check once real decisions exist.
