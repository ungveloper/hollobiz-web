# STEP 06D-3 — edit proposal items while approving

Platform root can now fix a learning proposal in the approval panel instead of rejecting it. Per item, "내용 수정" opens an editor:

- **승인할 내용**: the text that becomes the knowledge revision (1–500 characters, leading/trailing whitespace trimmed).
- **등록 방식**: "신규 지식으로 등록" or "기존 지식 수정". An update can only name an entry this proposal was compared with that is active now, and it sends the revision shown to the approver (CAS). The entry keeps its own category and title.
- **새 카테고리 이름**: when the proposal creates a new category, its name can be changed (useful when the same name already exists). An existing category cannot be renamed here.

The edit is sent with the approval only. The stored proposal (`change_items.proposed_snapshot`) is never changed, so the original AI text and the approved revision can always be compared. The audit row records how many items were edited (`metadata.edited`), never the text.

An edited item replaces the approver's explicit choice for the checks that only an edit can resolve:

- `uncertain` facts and `duplicate`/`conflict`/`uncertain` comparisons become approvable.
- `knowledge_changed` is not applied to edited items: the approver saw the current knowledge. Exact/normalized duplicates of current approved text are still refused, and an update still fails if the target moved past the revision the approver saw.

Unedited items behave exactly as in 06D-2.

## SQL `knowledge-v1/25-review-approval-edit.sql`

- New `approve_review_v2(text,uuid,bigint,uuid,uuid,jsonb)` owned by the existing `<id>_approve_exec`; only `<id>_conv_write` may execute. No new role, grant or policy; the executor gets schema CREATE only while the function is created and loses it in the same transaction.
- Item shape: `{itemId, minimumRole}` or `{itemId, minimumRole, edit:{content, action:'new'|'update', target:{entryId, revisionNo}|null, categoryName:string|null}}`. Items JSON ≤128 KiB.
- New refusal: `not_approvable` / `edit` when an update names an entry outside the proposal's comparison.
- `approve_review_v1` stays so a server without 06D-3 keeps working; the 06D-3 server calls only v2.
- Duplicate-run guard, 06D-2 prerequisite check, synthetic fixture rolled back (`P0613`) with before/after row counts. Fresh installs include it; registry template regenerated.
- Rollback (rendered per tenant outside the repo): drops v2 only. Deploy a server without 06D-3 first.

## Server and screen

- `approveConversationReview` now checks and calls v2 (exact body, owner, ACL, column grants and policies as before).
- `POST /api/admin/review-approval` accepts edits: body ≤128 KiB, items ≤96 KiB, exact keys, code-point bounds. New error reason `edit`.
- Approval panel: "내용 수정" per item (textarea with counter, action radio, target select with its current approved content, new category name), inline validation, blocked-item hint pointing to the editor. Stale messages now suggest reopening and editing.

## Verification

- Mocked: 328/328 tests, typecheck, lint, build.
- Real local PostgreSQL 16: full fresh install including 25 PASS (separate cluster); 25 on top of 24 PASS; rerun stops; rollback then reapply PASS; actual server module: unedited uncertain refused → edited approve with new category name → replay `already_done` → edited update of a compared entry using the revision from the detail API (revision 2 written, proposal text unchanged, audit `edited:1`).
- Real Supabase hollobiz-web: 25 applied PASS, function body md5 matches the repo, no public EXECUTE, 0 persistent rows.
- Screens checked with mocked API responses (desktop and mobile).
- Still required: apply 25 to cheongmac-ai (owner), live approve-with-edit once real proposals exist.
