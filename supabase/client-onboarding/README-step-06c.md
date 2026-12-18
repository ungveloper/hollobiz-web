# STEP 06C — admin review UI (read-only)

New root-only page `/admin/reviews` (sidebar "학습 검토"). The server page redirects to `/admin` without a root session; the existing review APIs recheck root on every request.

- List: client selector (from the existing `/api/admin/clients` list, draft/archived hidden), kind toggle (학습 제안 / 한도 초과 원문), existing `POST /api/admin/review-queue` with limit 20 and the exact microsecond cursor ("더 보기"). Rows already shown are not repeated; pages are not one snapshot and no total count is shown.
- Detail: right Sheet (mobile full width, desktop `sm:max-w-xl`) using the existing `POST /api/admin/review-detail` with the exact bigint version string. Shows source text, each item (target, operation, base revision, proposed and approval roles), stored before/proposed snapshots, and per-target current comparison (`same_revision`, `revision_changed`, `missing`, `draft`, `archived`). Overflow shows the source only and is not compared.
- Untrusted data: source text and JSON are rendered as React text only (no HTML, markdown, `dangerouslySetInnerHTML`), not logged, not stored in the browser. Requests use `no-store` and are aborted when the sheet closes or the selection changes. Error codes map to fixed Korean messages.
- Notices on screen: point-in-time view, not approval evidence; direct minimum role only, ancestor permissions not applied; comparison covers stored references only.
- Not included: approve, modify, reject (STEP 06D), customer membership review rights, new API, SQL, DB permissions, env vars, packages or provider calls. Existing APIs and server modules are unchanged. `common-sidebar.tsx` only gains one icon key.

Verification: `admin-review-view.test.mjs` 11 tests (request bodies, client filter, page/detail binding, error mapping, display helpers, read-only source guards) plus the existing 275 = 286/286; typecheck, lint, build 33/33. Screens were checked with mocked API responses only. Real login and DB check on the developer machine is still required; both review queues are currently empty, so only empty lists can be checked live.
