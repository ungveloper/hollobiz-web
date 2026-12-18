# STEP 06E-2 — version list and restore of approved knowledge

Platform root can now see every revision of an approved knowledge entry and put an earlier one back. In the history detail (06E-1) each approved item has a "버전 기록" button. The version view lists all revisions newest first (content, title, minimum role, who approved and when, "N번째 버전에서 복원" for restored ones) and offers "이 버전으로 복원" on every earlier revision whose content differs from the current one.

A restore never edits or deletes a revision. The chosen revision (title, content, attributes, minimum role, source message) is copied as revision current+1, approved by the restoring root now, and the entry pointer moves to it. The confirmation shows the text and the minimum role it brings back. Pending proposals that compared against the old pointer become stale through the existing 06D checks (CAS and `knowledge_changed`).

## SQL `knowledge-v1/27-knowledge-restore.sql`

- New NOLOGIN role `<id>_restore_exec` owning `read_knowledge_revisions_v1(text,uuid)` (STABLE) and `restore_knowledge_revision_v1(text,uuid,integer,integer,uuid,uuid)` (VOLATILE), both SECURITY DEFINER with `row_security=on` and fixed search_path. Only `<id>_conv_write` may execute.
- 8 policies `knowledge_restore_*`: tenant-wide narrow reads of entries, revisions, categories, category revisions and restore audit rows; INSERT of revisions (revision_no > 1, approver and time required); UPDATE of the entry pointer only for active entries; INSERT of `knowledge.revision.restore` audit rows only. 52 column grants, no DELETE, no table-wide grant.
- Unique index `knowledge_restore_once_idx` on `audit_events(client_id,correlation_id)` for restores: a retried request replays (`already_done`) instead of restoring twice.
- Restore rules: READ COMMITTED, tenant learning lock (same as approvals), CAS on the revision the approver saw (`stale/revision` with the current number), entry must be active (`stale/status`), category active (`stale/category`), only an earlier revision (`not_restorable/revision`), not identical to the current one (`not_restorable/same`), no duplicate of another active entry's current text with the identity-index normalization (`stale/duplicate`). Audit metadata holds revision numbers only.
- No `FOR UPDATE` on the entry: under RLS it would require the UPDATE policy and hide archived rows; the lock plus the CAS update (row count must be 1) serialize writers.
- List limits: 100 revisions, 192 KiB of text, 256 KiB response (`too_large`).
- Duplicate-run guard, 06D-2/06E-1 prerequisite check, writer-safety check, synthetic fixture rolled back (`P0615`) with before/after row counts; fixture texts carry a random token. Restore records kept from an earlier install (after a rollback) are allowed and re-validated by the unique index.
- Fresh installs include it; registry template regenerated.
- Rollback (rendered per tenant outside the repo): drops the two functions, 8 policies, index, grants and role; restored revisions and audit rows stay. Deploy a server without 06E-2 first.

## Server and screen

- `readKnowledgeRevisions` (read-only repeatable read) / `restoreKnowledgeRevision` (read committed) check the boundary before every call (exact bodies, owner, flags, ACL, role flags, exact select/update/insert column set, 8 policies, helper EXECUTE, unique index) and parse results strictly.
- `POST /api/admin/knowledge-revisions`, `POST /api/admin/knowledge-restore`: platform root only, same runtime lock and gates as the review routes; actor from the session. Errors: `KNOWLEDGE_NOT_FOUND` 404, `KNOWLEDGE_REVISIONS_TOO_LARGE` 413, `KNOWLEDGE_RESTORE_STALE` 409 (+reason), `KNOWLEDGE_NOT_RESTORABLE` 422 (+reason), `KNOWLEDGE_RESTORE_UNAVAILABLE` 503 (retry with the same request ID is safe).

## Verification

- Mocked: 353/353 tests, typecheck, lint, build.
- Real local PostgreSQL 16: 27 on a database with existing decisions PASS; rerun stops; rollback (with restore records) then reinstall PASS; separate fresh install including 27 PASS, rollback and reapply PASS. Actual server module: list, two concurrent restores with the same CAS (one restored, one `stale/revision`), replay `already_done`, revision appended and older ones unchanged, `same` and `duplicate` refusals, writer direct read/update denied, extra grant → boundary invalid, one audit row.
- Screens checked with mocked API responses (desktop and mobile).
- Still required: apply 27 to cheongmac-ai (owner); live restore once real approved knowledge exists.
