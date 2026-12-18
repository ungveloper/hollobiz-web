// STEP 06C: display-only helpers for the root review screen.
// Everything returned by the review APIs is untrusted display data. These helpers
// never interpret stored text as HTML or instructions, and never log their input.

export type ReviewViewKind = "proposal" | "overflow";
export type ReviewViewCursor = { createdAt: string; reviewId: string };
export type ReviewViewRow = ReviewViewCursor & {
  conversationId: string;
  sourceMessageId: string | null;
  status: "draft" | "pending" | "conflict" | "review_overflow";
  requestVersion: string | null;
};
export type ReviewViewPage = { items: ReviewViewRow[]; nextCursor: ReviewViewCursor | null };
export type ReviewViewClient = { id: string; name: string; status: string };
export type ReviewViewTarget = {
  targetType: string;
  targetId: string;
  baseRevisionNo: number;
  currentRevisionNo: number | null;
  localStatus: string | null;
  directMinimumRole: string | null;
  comparisonStatus: string;
  lastApprovedSnapshot: unknown;
};
export type ReviewViewItem = {
  itemId: string;
  targetType: string;
  targetId: string | null;
  operation: string;
  baseRevisionNo: number | null;
  beforeSnapshot: unknown;
  proposedSnapshot: unknown;
  proposedMinimumRole: string;
  requiredApprovalRole: string;
  status: string;
  referenceMode: string | null;
  targets: ReviewViewTarget[];
};
export type ReviewViewDetail = {
  kind: ReviewViewKind;
  reviewId: string;
  reviewStatus: string;
  requestVersion: string | null;
  createdAt: string;
  source: { messageId: string; intent: string; content: string } | null;
  comparison: "loaded" | "not_applicable";
  items: ReviewViewItem[];
};

export const REVIEW_PAGE_SIZE = 20;

export const reviewKindLabels: Record<ReviewViewKind, string> = { proposal: "학습 제안", overflow: "한도 초과 원문" };
export const reviewStatusLabels: Record<string, string> = {
  draft: "초안",
  pending: "검토 대기",
  conflict: "충돌",
  review_overflow: "한도 초과 원문",
  approved: "승인됨",
  rejected: "반려됨",
  cancelled: "취소됨",
};
export const targetTypeLabels: Record<string, string> = { category: "카테고리", attribute: "속성", entry: "지식", relation: "관계" };
export const operationLabels: Record<string, string> = { create: "신규", update: "수정", archive: "보관", restore: "복구" };
export const roleLabels: Record<string, string> = { owner: "대표 관리자", admin: "일반 관리자", staff: "직원", public: "일반 사용자" };
export const intentLabels: Record<string, string> = {
  general: "일반 대화",
  question: "질문",
  learning: "학습",
  mixed: "질문·학습 혼합",
  uncertain: "불확실",
  unclassified: "미분류",
  review_overflow: "한도 초과 원문",
};
export const localStatusLabels: Record<string, string> = { active: "활성", archived: "보관됨", draft: "승인 전" };
export const referenceModeLabels: Record<string, string> = {
  direct: "대상 직접 지정",
  learning_targets: "AI 비교 대상",
  no_reference: "비교 대상 없음",
};
export const comparisonLabels: Record<string, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  same_revision: { label: "같은 revision", variant: "secondary" },
  revision_changed: { label: "revision 변경됨", variant: "destructive" },
  missing: { label: "현재 없음", variant: "outline" },
  draft: { label: "승인 전", variant: "outline" },
  archived: { label: "보관됨", variant: "outline" },
};

const errorMessages: Record<string, string> = {
  UNAUTHORIZED: "최고 관리자 로그인이 필요합니다. 다시 로그인해 주세요.",
  AUTH_NOT_CONFIGURED: "인증 설정을 확인할 수 없습니다.",
  INVALID_ORIGIN: "허용되지 않은 요청입니다. 페이지를 새로고침해 주세요.",
  INVALID_REQUEST: "요청 값이 올바르지 않습니다. 목록을 새로고침해 주세요.",
  INVALID_JSON: "요청 값이 올바르지 않습니다. 목록을 새로고침해 주세요.",
  BODY_TOO_LARGE: "요청이 너무 큽니다.",
  CLIENT_NOT_READY: "이 고객사는 현재 검토 조회를 사용할 수 있는 상태가 아닙니다.",
  CONNECTION_REVERIFY_REQUIRED: "고객사 연결 정보가 바뀌었습니다. 연결을 다시 확인한 뒤 새로고침해 주세요.",
  REQUEST_ABORTED: "조회가 취소되었습니다.",
  REVIEW_NOT_FOUND: "검토 항목을 찾을 수 없습니다. 이미 처리되었을 수 있으니 목록을 새로고침해 주세요.",
  REVIEW_VERSION_CHANGED: "검토 항목이 그 사이에 변경되었습니다. 목록을 새로고침해 주세요.",
  REVIEW_DETAIL_TOO_LARGE: "상세 내용이 너무 커서 표시할 수 없습니다.",
  REVIEW_QUEUE_UNAVAILABLE: "검토 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.",
  REVIEW_DETAIL_UNAVAILABLE: "검토 상세를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.",
  REGISTRY_UNAVAILABLE: "고객사 목록을 불러오지 못했습니다.",
  REVIEW_ALREADY_DECIDED: "이미 다른 요청으로 처리된 항목입니다. 목록을 새로고침해 주세요.",
  REVIEW_DECISION_TOO_LARGE: "항목이 너무 많아 이 화면에서 처리할 수 없습니다.",
  REVIEW_DECISION_REJECTED: "처리할 수 없는 상태의 항목입니다. 목록을 새로고침해 주세요.",
  REVIEW_DECISION_UNAVAILABLE: "처리 결과를 확인하지 못했습니다. 같은 버튼으로 다시 시도하면 중복 없이 처리됩니다.",
};
export function reviewErrorMessage(code: unknown, fallback = "요청을 처리하지 못했습니다. 다시 시도해 주세요.") {
  return typeof code === "string" && Object.hasOwn(errorMessages, code) ? errorMessages[code] : fallback;
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string";
const nullableText = (v: unknown): v is string | null => v === null || typeof v === "string";
const intOrNull = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isInteger(v));

export function queueRequestBody(clientId: string, kind: ReviewViewKind, cursor: ReviewViewCursor | null) {
  return { clientId, kind, limit: REVIEW_PAGE_SIZE, cursor: cursor && { createdAt: cursor.createdAt, reviewId: cursor.reviewId } };
}
export function detailRequestBody(clientId: string, kind: ReviewViewKind, row: ReviewViewRow) {
  return { clientId, kind, reviewId: row.reviewId, requestVersion: kind === "proposal" ? row.requestVersion : null };
}

// Clients shown in the selector. Draft and archived clients have no review data path.
export function reviewClients(v: unknown): ReviewViewClient[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap(c => record(c) && text(c.id) && text(c.status) && c.status !== "draft" && c.status !== "archived"
    ? [{ id: c.id, name: text(c.display_name) && c.display_name ? c.display_name : c.id, status: c.status }]
    : []);
}

// The server already validated the page strictly. This light check only refuses
// shapes the screen cannot render, and keeps the cursor string untouched (microseconds).
export function parseQueuePage(v: unknown, clientId: string, kind: ReviewViewKind): ReviewViewPage | null {
  if (!record(v) || v.ok !== true || v.clientId !== clientId || v.kind !== kind || !Array.isArray(v.items) || v.items.length > REVIEW_PAGE_SIZE) return null;
  const items: ReviewViewRow[] = [];
  for (const r of v.items) {
    if (!record(r) || !text(r.reviewId) || !text(r.createdAt) || !text(r.conversationId) || !nullableText(r.sourceMessageId) || !nullableText(r.requestVersion) || !text(r.status) || !Object.hasOwn(reviewStatusLabels, r.status)) return null;
    if (kind === "proposal" ? r.requestVersion === null || r.status === "review_overflow" : r.requestVersion !== null || r.status !== "review_overflow") return null;
    items.push({ reviewId: r.reviewId, createdAt: r.createdAt, conversationId: r.conversationId, sourceMessageId: r.sourceMessageId, requestVersion: r.requestVersion, status: r.status as ReviewViewRow["status"] });
  }
  let nextCursor: ReviewViewCursor | null = null;
  if (v.nextCursor !== null) {
    if (!record(v.nextCursor) || !text(v.nextCursor.createdAt) || !text(v.nextCursor.reviewId)) return null;
    nextCursor = { createdAt: v.nextCursor.createdAt, reviewId: v.nextCursor.reviewId };
  }
  return { items, nextCursor };
}

// Appends a later page, dropping rows already shown (pages are not one snapshot).
export function appendPage(current: ReviewViewRow[], next: ReviewViewRow[]) {
  const seen = new Set(current.map(r => r.reviewId));
  return [...current, ...next.filter(r => !seen.has(r.reviewId))];
}

function parseTarget(t: unknown): ReviewViewTarget | null {
  if (!record(t) || !text(t.targetType) || !text(t.targetId) || typeof t.baseRevisionNo !== "number" || !intOrNull(t.currentRevisionNo) || !nullableText(t.localStatus) || !nullableText(t.directMinimumRole) || !text(t.comparisonStatus)) return null;
  return { targetType: t.targetType, targetId: t.targetId, baseRevisionNo: t.baseRevisionNo, currentRevisionNo: t.currentRevisionNo, localStatus: t.localStatus, directMinimumRole: t.directMinimumRole, comparisonStatus: t.comparisonStatus, lastApprovedSnapshot: t.lastApprovedSnapshot ?? null };
}

export function parseDetail(v: unknown, clientId: string, row: ReviewViewRow, kind: ReviewViewKind): ReviewViewDetail | null {
  if (!record(v) || v.ok !== true || v.clientId !== clientId || !record(v.detail)) return null;
  const d = v.detail;
  if (d.kind !== kind || d.reviewId !== row.reviewId || d.requestVersion !== (kind === "proposal" ? row.requestVersion : null) || !text(d.reviewStatus) || !text(d.createdAt) || !Array.isArray(d.items)) return null;
  let source: ReviewViewDetail["source"] = null;
  if (d.source !== null) {
    if (!record(d.source) || !text(d.source.messageId) || !text(d.source.intent) || !text(d.source.content)) return null;
    source = { messageId: d.source.messageId, intent: d.source.intent, content: d.source.content };
  }
  const cmp = v.currentComparison;
  let refs: unknown[] = [];
  if (kind === "overflow") {
    if (cmp !== "not_applicable" || d.items.length !== 0) return null;
  } else {
    if (!record(cmp) || cmp.status !== "loaded" || cmp.coverage !== "stored_references_only" || !Array.isArray(cmp.items) || cmp.items.length !== d.items.length) return null;
    refs = cmp.items;
  }
  const items: ReviewViewItem[] = [];
  for (let index = 0; index < d.items.length; index++) {
    const i = d.items[index], ref = refs[index];
    if (!record(i) || !text(i.itemId) || !text(i.targetType) || !nullableText(i.targetId) || !text(i.operation) || !intOrNull(i.baseRevisionNo) || !text(i.proposedMinimumRole) || !text(i.requiredApprovalRole) || !text(i.status)) return null;
    if (!record(ref) || ref.itemId !== i.itemId || !text(ref.referenceMode) || !Array.isArray(ref.targets)) return null;
    const targets: ReviewViewTarget[] = [];
    for (const t of ref.targets) { const parsed = parseTarget(t); if (!parsed) return null; targets.push(parsed); }
    items.push({ itemId: i.itemId, targetType: i.targetType, targetId: i.targetId, operation: i.operation, baseRevisionNo: i.baseRevisionNo, beforeSnapshot: i.beforeSnapshot ?? null, proposedSnapshot: i.proposedSnapshot ?? null, proposedMinimumRole: i.proposedMinimumRole, requiredApprovalRole: i.requiredApprovalRole, status: i.status, referenceMode: ref.referenceMode, targets });
  }
  return { kind, reviewId: d.reviewId as string, reviewStatus: d.reviewStatus, requestVersion: d.requestVersion as string | null, createdAt: d.createdAt, source, comparison: kind === "overflow" ? "not_applicable" : "loaded", items };
}

// Display only: KST, second precision. Never use this value as a cursor.
export function formatKst(utc: string) {
  const n = Date.parse(utc);
  if (!Number.isFinite(n)) return utc;
  return new Date(n).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

// Opaque JSON shown as indented plain text inside <pre>; React escapes it.
export function snapshotText(v: unknown) {
  if (v === null || v === undefined) return "없음";
  try { return JSON.stringify(v, null, 2) ?? "표시할 수 없음"; } catch { return "표시할 수 없음"; }
}

export function label(map: Record<string, string>, v: string | null | undefined, empty = "—") {
  if (v === null || v === undefined) return empty;
  return Object.hasOwn(map, v) ? map[v] : v;
}

export function shortId(id: string) {
  return id.length > 8 ? id.slice(0, 8) : id;
}

// STEP 06D-1: reject a proposal or mark an overflow marker handled. The same requestId is reused
// for retries of one decision so an uncertain result never creates a second decision.
export const REVIEW_REASON_MAX = 500;
export function normalizeReviewReason(v: string): { ok: true; reason: string | null } | { ok: false; message: string } {
  const reason = v.replace(/\r\n?/g, "\n").trim();
  if (!reason) return { ok: true, reason: null };
  if ([...reason].length > REVIEW_REASON_MAX) return { ok: false, message: `사유는 ${REVIEW_REASON_MAX}자 이하로 입력해 주세요.` };
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(reason) || /[\ud800-\udfff]/.test(reason.replace(/[\ud800-\udbff][\udc00-\udfff]/g, ""))) return { ok: false, message: "사유에 사용할 수 없는 문자가 있습니다." };
  return { ok: true, reason };
}
export function decisionRequestBody(clientId: string, kind: ReviewViewKind, row: ReviewViewRow, requestId: string, reason: string | null) {
  return { clientId, kind, reviewId: row.reviewId, requestVersion: kind === "proposal" ? row.requestVersion : null, requestId, reason: kind === "proposal" ? reason : null };
}
export type ReviewDecisionOutcome = "rejected" | "resolved" | "already_done";
export function parseDecision(v: unknown, clientId: string, kind: ReviewViewKind, row: ReviewViewRow): ReviewDecisionOutcome | null {
  if (!record(v) || v.ok !== true || v.clientId !== clientId || v.kind !== kind || v.reviewId !== row.reviewId) return null;
  if (kind === "proposal" && v.result === "rejected" && text(v.requestVersion)) return "rejected";
  if (kind === "overflow" && v.result === "resolved" && v.requestVersion === null) return "resolved";
  if (v.result === "already_done" && v.requestVersion === null) return "already_done";
  return null;
}
export const decisionDoneMessages: Record<ReviewDecisionOutcome, string> = {
  rejected: "학습 제안을 반려했습니다. 승인 지식은 바뀌지 않았습니다.",
  resolved: "범위 초과 원문을 처리 완료로 기록했습니다. 원문은 그대로 보관됩니다.",
  already_done: "이미 같은 요청으로 처리된 항목입니다.",
};
