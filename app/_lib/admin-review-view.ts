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
  REVIEW_APPROVAL_UNAVAILABLE: "승인 결과를 확인하지 못했습니다. 같은 버튼으로 다시 시도하면 중복 없이 처리됩니다.",
  REVIEW_APPROVAL_STALE: "제안 이후 승인 지식이 바뀌어 이 제안을 그대로 승인할 수 없습니다. 반려 후 다시 학습시켜 주세요.",
  REVIEW_NOT_APPROVABLE: "이 제안에는 그대로 승인할 수 없는 항목이 있습니다. ‘내용 수정’으로 고쳐 승인하거나 반려해 주세요.",
  REVIEW_HISTORY_UNAVAILABLE: "처리 이력을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.",
  REVIEW_HISTORY_NOT_FOUND: "처리 기록을 찾을 수 없습니다. 목록을 새로고침해 주세요.",
  KNOWLEDGE_NOT_FOUND: "승인 지식을 찾을 수 없습니다. 처리 기록을 다시 조회해 주세요.",
  KNOWLEDGE_REVISIONS_UNAVAILABLE: "버전 기록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.",
  KNOWLEDGE_REVISIONS_TOO_LARGE: "버전이 너무 많거나 내용이 커서 이 화면에서 표시할 수 없습니다.",
  KNOWLEDGE_RESTORE_UNAVAILABLE: "복원 결과를 확인하지 못했습니다. 같은 버튼으로 다시 시도하면 중복 없이 처리됩니다.",
  KNOWLEDGE_RESTORE_REJECTED: "복원할 수 없는 상태입니다. 버전 기록을 다시 조회해 주세요.",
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

// STEP 06D-2: approve a whole proposal. The server re-checks everything under the tenant lock; these helpers
// only preview what will be written and collect the approver's confirmed minimum role for each item.
export const approvalRoles = ["owner", "admin", "staff", "public"] as const;
export type ApprovalRole = (typeof approvalRoles)[number];
export const approvalRoleHelp: Record<ApprovalRole, string> = {
  owner: "대표 관리자만 볼 수 있습니다.",
  admin: "관리자 이상만 볼 수 있습니다.",
  staff: "직원 이상이 볼 수 있습니다.",
  public: "고객을 포함한 모든 사용자가 볼 수 있습니다.",
};
export type ApprovalBlock = "format" | "uncertain" | "kind" | "category" | "edit";
// STEP 06D-3: entries this proposal was compared with that are active now; an edited update may only name one of these.
export type ApprovalTargetOption = { entryId: string; revisionNo: number; title: string | null; content: string | null };
export type ApprovalPreview = {
  itemId: string;
  action: "create" | "update" | null;
  content: string | null;
  category: { kind: "existing"; id: string } | { kind: "new"; name: string } | null;
  targetId: string | null;
  suggestedRole: ApprovalRole;
  block: ApprovalBlock | null;
  targets: ApprovalTargetOption[];
  editable: boolean;
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isRole = (v: unknown): v is ApprovalRole => typeof v === "string" && (approvalRoles as readonly string[]).includes(v);
function approvalTargets(item: ReviewViewItem): ApprovalTargetOption[] {
  if (item.referenceMode !== "learning_targets") return [];
  return item.targets.flatMap(t => {
    if (t.targetType !== "entry" || t.localStatus !== "active" || t.currentRevisionNo === null || !uuidPattern.test(t.targetId)) return [];
    const snap = record(t.lastApprovedSnapshot) ? t.lastApprovedSnapshot : {};
    return [{ entryId: t.targetId, revisionNo: t.currentRevisionNo, title: typeof snap.title === "string" ? snap.title : null, content: typeof snap.content === "string" ? snap.content : null }];
  });
}
export function approvalPreview(item: ReviewViewItem): ApprovalPreview {
  const result = previewBase(item);
  // Only a supported learning_fact_v3 item with a readable category can be fixed by an approver edit.
  return { ...result, targets: approvalTargets(item), editable: result.block !== "format" && result.category !== null };
}
function previewBase(item: ReviewViewItem): Omit<ApprovalPreview, "targets" | "editable"> {
  const p = item.proposedSnapshot;
  const base = { itemId: item.itemId, action: null, content: null, category: null, targetId: null, suggestedRole: "owner" as ApprovalRole };
  if (item.targetType !== "entry" || item.operation !== "create" || item.targetId !== null || item.baseRevisionNo !== null || !record(p) || p.format !== "learning_fact_v3" || !record(p.fact) || !record(p.comparison) || !record(p.category)) return { ...base, block: "format" };
  const fact = p.fact, cmp = p.comparison, cat = p.category;
  const content = typeof fact.evidence === "string" && fact.evidence.trim() ? fact.evidence : null;
  const suggestedRole = fact.uncertain === false && isRole(fact.suggested_minimum_role) ? fact.suggested_minimum_role : "owner";
  if (!content) return { ...base, block: "format" };
  const category: ApprovalPreview["category"] = typeof cat.category_id === "string" && uuidPattern.test(cat.category_id) ? { kind: "existing", id: cat.category_id }
    : cat.category_id === null && typeof cat.new_category_name === "string" && cat.new_category_name.trim() ? { kind: "new", name: cat.new_category_name.replace(/\s+/g, " ").trim() } : null;
  const targets = Array.isArray(cmp.targets) ? cmp.targets : null;
  const target = targets?.length === 1 && record(targets[0]) && typeof targets[0].entryId === "string" && uuidPattern.test(targets[0].entryId) ? targets[0].entryId : null;
  const action: ApprovalPreview["action"] = cmp.kind === "new" && targets?.length === 0 ? "create" : cmp.kind === "update" && target ? "update" : null;
  const preview = { itemId: item.itemId, action, content, category, targetId: action === "update" ? target : null, suggestedRole };
  if (fact.uncertain !== false) return { ...preview, block: "uncertain" };
  if (!action) return { ...preview, block: "kind" };
  if (!category) return { ...preview, block: "format" };
  if (action === "update" && category.kind === "new") return { ...preview, block: "category" };
  return { ...preview, block: null };
}
export const approvalBlockMessages: Record<ApprovalBlock, string> = {
  format: "지원하지 않는 제안 형식입니다.",
  uncertain: "AI가 불확실하다고 표시한 사실은 그대로 승인할 수 없습니다.",
  kind: "중복·충돌·불확실 비교 결과는 신규 등록이나 수정으로 바로 바꿀 수 없습니다.",
  category: "새 카테고리에 있는 기존 지식 수정은 지원하지 않습니다.",
  edit: "수정할 기존 지식은 이 제안이 비교한 지식 중에서만 고를 수 있습니다.",
};
export const approvalEditHint = "‘내용 수정’에서 내용과 등록 방식을 확인하면 승인할 수 있습니다.";
export const approvalStaleMessages: Record<string, string> = {
  category: "카테고리가 제안 이후 바뀌었거나 같은 이름의 카테고리가 이미 승인되었습니다.",
  target: "수정 대상 지식이 제안 이후 바뀌었거나 더 이상 활성 상태가 아닙니다.",
  duplicate: "같은 내용의 지식이 이미 승인되어 있습니다.",
  knowledge_changed: "제안 이후 같은 카테고리에 새 지식이 승인되어, 제안 당시 비교가 더 이상 최신이 아닙니다.",
};
export function approvalFailureMessage(v: unknown, previews: ApprovalPreview[]) {
  if (!record(v)) return null;
  const index = typeof v.itemId === "string" ? previews.findIndex(p => p.itemId === v.itemId) : -1;
  const where = index >= 0 ? `항목 ${index + 1}: ` : "";
  if (v.code === "REVIEW_APPROVAL_STALE" && typeof v.reason === "string" && Object.hasOwn(approvalStaleMessages, v.reason)) return `${where}${approvalStaleMessages[v.reason]} 상세 화면을 다시 열어 최신 내용을 확인한 뒤 내용을 수정해 승인하거나 반려해 주세요.`;
  if (v.code === "REVIEW_NOT_APPROVABLE" && typeof v.reason === "string" && Object.hasOwn(approvalBlockMessages, v.reason)) return `${where}${approvalBlockMessages[v.reason as ApprovalBlock]}`;
  return null;
}
// STEP 06D-3: approver edit. The stored proposal is never changed; the edit is sent with the approval only.
export const APPROVAL_TEXT_MAX = 500;
export type ApprovalEditDraft = { content: string; action: "new" | "update"; targetId: string | null; categoryName: string };
export type ApprovalEdit = { content: string; action: "new" | "update"; target: { entryId: string; revisionNo: number } | null; categoryName: string | null };
export const codePointLength = (s: string) => [...s].length;
export function approvalEditDraft(p: ApprovalPreview): ApprovalEditDraft {
  const targetId = p.targetId && p.targets.some(t => t.entryId === p.targetId) ? p.targetId : p.targets[0]?.entryId ?? null;
  return { content: p.content ?? "", action: p.action === "update" && targetId ? "update" : "new", targetId, categoryName: p.category?.kind === "new" ? p.category.name : "" };
}
export function approvalEditRequest(p: ApprovalPreview, d: ApprovalEditDraft): { ok: true; edit: ApprovalEdit } | { ok: false; message: string } {
  if (!p.editable) return { ok: false, message: approvalBlockMessages.format };
  const content = d.content.trim();
  if (!content || codePointLength(d.content) > APPROVAL_TEXT_MAX) return { ok: false, message: `내용은 공백이 아닌 1~${APPROVAL_TEXT_MAX}자로 입력해 주세요.` };
  if (d.action === "update") {
    const t = p.targets.find(o => o.entryId === d.targetId);
    if (!t) return { ok: false, message: "수정할 기존 지식을 선택해 주세요." };
    return { ok: true, edit: { content, action: "update", target: { entryId: t.entryId, revisionNo: t.revisionNo }, categoryName: null } };
  }
  if (p.category?.kind !== "new") return { ok: true, edit: { content, action: "new", target: null, categoryName: null } };
  const name = d.categoryName.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!name || codePointLength(name) > 200) return { ok: false, message: "새 카테고리 이름은 1~200자로 입력해 주세요." };
  return { ok: true, edit: { content, action: "new", target: null, categoryName: name === p.category.name ? null : name } };
}
export type ApprovalEntry = { itemId: string; minimumRole: ApprovalRole; edit?: ApprovalEdit };
export function approvalRequestBody(clientId: string, row: ReviewViewRow, requestId: string, entries: ApprovalEntry[]) {
  return { clientId, reviewId: row.reviewId, requestVersion: row.requestVersion, requestId, items: entries.map(r => r.edit
    ? { itemId: r.itemId, minimumRole: r.minimumRole, edit: { content: r.edit.content, action: r.edit.action, target: r.edit.target && { entryId: r.edit.target.entryId, revisionNo: r.edit.target.revisionNo }, categoryName: r.edit.categoryName } }
    : { itemId: r.itemId, minimumRole: r.minimumRole }) };
}
export type ReviewApprovalOutcome = { result: "approved"; created: number; updated: number; categoriesCreated: number } | { result: "already_done" };
const nonNegative = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
export function parseApproval(v: unknown, clientId: string, row: ReviewViewRow): ReviewApprovalOutcome | null {
  if (!record(v) || v.ok !== true || v.clientId !== clientId || v.reviewId !== row.reviewId) return null;
  if (v.result === "approved" && text(v.requestVersion) && nonNegative(v.created) && nonNegative(v.updated) && nonNegative(v.categoriesCreated)) return { result: "approved", created: v.created, updated: v.updated, categoriesCreated: v.categoriesCreated };
  if (v.result === "already_done" && v.requestVersion === null) return { result: "already_done" };
  return null;
}
export function approvalDoneMessage(o: ReviewApprovalOutcome) {
  if (o.result === "already_done") return "이미 같은 요청으로 승인된 제안입니다.";
  const parts = [o.created ? `신규 지식 ${o.created}건` : "", o.updated ? `수정 ${o.updated}건` : "", o.categoriesCreated ? `새 카테고리 ${o.categoriesCreated}개` : ""].filter(Boolean);
  return `학습 제안을 승인했습니다. ${parts.join(", ")}이 승인 지식에 반영되었습니다.`;
}

// STEP 06E-1: history of decided reviews. Read only; the screen never sends a decision from here.
export type ReviewViewMode = "queue" | "history";
export type ReviewHistoryCursor = { decidedAt: string; eventId: string };
export type ReviewHistoryResult = "approved" | "rejected" | "resolved";
export type ReviewHistoryRow = ReviewHistoryCursor & { reviewId: string; conversationId: string; result: ReviewHistoryResult; actorUserId: string; itemCount: number | null };
export type ReviewHistoryPage = { items: ReviewHistoryRow[]; nextCursor: ReviewHistoryCursor | null };
export type ReviewHistoryRevision = { revisionNo: number; title: string; content: string; minimumRole: string };
export type ReviewHistoryOutcome =
  | (ReviewHistoryRevision & { state: "resolved"; entryId: string; approvedAt: string; before: ReviewHistoryRevision | null; currentRevisionNo: number | null; entryStatus: string })
  | { state: "missing" | "ambiguous"; revisionNo: number };
export type ReviewHistoryItem = { itemId: string; targetType: string; operation: string; proposedSnapshot: unknown; proposedMinimumRole: string; status: string; decidedAt: string; result: ReviewHistoryOutcome | null };
export type ReviewHistoryDetail = {
  kind: ReviewViewKind;
  reviewId: string;
  result: ReviewHistoryResult;
  requestVersion: string | null;
  createdAt: string;
  decidedAt: string;
  actorUserId: string;
  source: { messageId: string; intent: string; content: string } | null;
  reason: string | null;
  summary: { edited: number | null; selfApproval: boolean | null; categoriesCreated: number | null } | null;
  items: ReviewHistoryItem[];
};
export const reviewModeLabels: Record<ReviewViewMode, string> = { queue: "처리 대기", history: "처리 이력" };
export const historyResultLabels: Record<ReviewHistoryResult, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  approved: { label: "승인됨", variant: "default" },
  rejected: { label: "반려됨", variant: "destructive" },
  resolved: { label: "처리 완료", variant: "secondary" },
};
export function historyRequestBody(clientId: string, kind: ReviewViewKind, cursor: ReviewHistoryCursor | null) {
  return { clientId, kind, limit: REVIEW_PAGE_SIZE, cursor: cursor && { decidedAt: cursor.decidedAt, eventId: cursor.eventId } };
}
export function historyDetailRequestBody(clientId: string, kind: ReviewViewKind, row: ReviewHistoryRow) {
  return { clientId, kind, reviewId: row.reviewId };
}
const historyResults = ["approved", "rejected", "resolved"];
const positiveInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
// The server validated the page strictly; this only refuses shapes the screen cannot render and keeps the cursor as is.
export function parseHistoryPage(v: unknown, clientId: string, kind: ReviewViewKind): ReviewHistoryPage | null {
  if (!record(v) || v.ok !== true || v.clientId !== clientId || v.kind !== kind || !Array.isArray(v.items) || v.items.length > REVIEW_PAGE_SIZE) return null;
  const items: ReviewHistoryRow[] = [];
  for (const r of v.items) {
    if (!record(r) || !text(r.eventId) || !text(r.reviewId) || !text(r.conversationId) || !text(r.actorUserId) || !text(r.decidedAt) || !text(r.result) || !historyResults.includes(r.result) || !(r.itemCount === null || positiveInt(r.itemCount))) return null;
    if (kind === "proposal" ? r.result === "resolved" || r.itemCount === null : r.result !== "resolved" || r.itemCount !== null) return null;
    items.push({ eventId: r.eventId, reviewId: r.reviewId, conversationId: r.conversationId, actorUserId: r.actorUserId, decidedAt: r.decidedAt, result: r.result as ReviewHistoryResult, itemCount: r.itemCount });
  }
  let nextCursor: ReviewHistoryCursor | null = null;
  if (v.nextCursor !== null) {
    if (!record(v.nextCursor) || !text(v.nextCursor.decidedAt) || !text(v.nextCursor.eventId)) return null;
    nextCursor = { decidedAt: v.nextCursor.decidedAt, eventId: v.nextCursor.eventId };
  }
  return { items, nextCursor };
}
export function appendHistoryPage(current: ReviewHistoryRow[], next: ReviewHistoryRow[]) {
  const seen = new Set(current.map(r => r.eventId));
  return [...current, ...next.filter(r => !seen.has(r.eventId))];
}
function parseRevision(v: unknown): ReviewHistoryRevision | null {
  return record(v) && positiveInt(v.revisionNo) && text(v.title) && text(v.content) && text(v.minimumRole) ? { revisionNo: v.revisionNo, title: v.title, content: v.content, minimumRole: v.minimumRole } : null;
}
function parseOutcome(v: unknown): ReviewHistoryOutcome | null | undefined {
  if (v === null) return null;
  if (!record(v) || !positiveInt(v.revisionNo)) return undefined;
  if (v.state === "missing" || v.state === "ambiguous") return { state: v.state, revisionNo: v.revisionNo };
  const revision = parseRevision(v);
  if (v.state !== "resolved" || !revision || !text(v.entryId) || !text(v.approvedAt) || !text(v.entryStatus) || !(v.currentRevisionNo === null || positiveInt(v.currentRevisionNo))) return undefined;
  const before = v.before === null ? null : parseRevision(v.before);
  if (v.before !== null && !before) return undefined;
  return { ...revision, state: "resolved", entryId: v.entryId, approvedAt: v.approvedAt, before, currentRevisionNo: v.currentRevisionNo, entryStatus: v.entryStatus };
}
const nullableCount = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isInteger(v) && v >= 0);
export function parseHistoryDetail(v: unknown, clientId: string, kind: ReviewViewKind, row: ReviewHistoryRow): ReviewHistoryDetail | null {
  if (!record(v) || v.ok !== true || v.clientId !== clientId || !record(v.history)) return null;
  const h = v.history;
  if (h.kind !== kind || h.reviewId !== row.reviewId || h.result !== row.result || !text(h.createdAt) || !text(h.decidedAt) || !text(h.actorUserId) || !nullableText(h.requestVersion) || !nullableText(h.reason) || !Array.isArray(h.items)) return null;
  let source: ReviewHistoryDetail["source"] = null;
  if (h.source !== null) {
    if (!record(h.source) || !text(h.source.messageId) || !text(h.source.intent) || !text(h.source.content)) return null;
    source = { messageId: h.source.messageId, intent: h.source.intent, content: h.source.content };
  }
  let summary: ReviewHistoryDetail["summary"] = null;
  if (h.summary !== null) {
    const s = h.summary;
    if (!record(s) || !nullableCount(s.edited) || !nullableCount(s.categoriesCreated) || !(s.selfApproval === null || typeof s.selfApproval === "boolean")) return null;
    summary = { edited: s.edited, selfApproval: s.selfApproval, categoriesCreated: s.categoriesCreated };
  }
  const items: ReviewHistoryItem[] = [];
  for (const i of h.items) {
    if (!record(i) || !text(i.itemId) || !text(i.targetType) || !text(i.operation) || !text(i.proposedMinimumRole) || !text(i.status) || !text(i.decidedAt)) return null;
    const result = parseOutcome(i.result);
    if (result === undefined || (h.result === "approved") !== (result !== null)) return null;
    items.push({ itemId: i.itemId, targetType: i.targetType, operation: i.operation, proposedSnapshot: i.proposedSnapshot ?? null, proposedMinimumRole: i.proposedMinimumRole, status: i.status, decidedAt: i.decidedAt, result });
  }
  if (kind === "overflow" ? items.length !== 0 || !source : items.length === 0) return null;
  return { kind, reviewId: row.reviewId, result: row.result, requestVersion: h.requestVersion, createdAt: h.createdAt, decidedAt: h.decidedAt, actorUserId: h.actorUserId, source, reason: h.reason, summary, items };
}
// Who decided: the signed-in root is shown as "나"; anyone else by a short ID only (no directory lookup here).
export function actorLabel(actorUserId: string, me: string | null) {
  return me !== null && actorUserId === me ? "나" : `다른 관리자 (${shortId(actorUserId)})`;
}
// The proposed fact as the AI stored it (learning_fact_v3), for a readable before/after; anything else shows as raw JSON.
export function proposedFact(snapshot: unknown): { content: string; category: string | null; uncertain: boolean } | null {
  if (!record(snapshot) || snapshot.format !== "learning_fact_v3" || !record(snapshot.fact) || !text(snapshot.fact.evidence)) return null;
  const cat = record(snapshot.category) ? snapshot.category : {};
  return { content: snapshot.fact.evidence, category: text(cat.new_category_name) ? cat.new_category_name : null, uncertain: snapshot.fact.uncertain !== false };
}
// Point-in-time pointer of the entry the approval wrote to. Not a permission or freshness guarantee.
export function historyCurrentLabel(o: Extract<ReviewHistoryOutcome, { state: "resolved" }>): { label: string; variant: "default" | "secondary" | "outline" | "destructive" } {
  if (o.entryStatus === "archived") return { label: "보관됨", variant: "outline" };
  if (o.entryStatus !== "active" || o.currentRevisionNo === null) return { label: "비활성", variant: "outline" };
  if (o.currentRevisionNo === o.revisionNo) return { label: "현재 적용 중", variant: "secondary" };
  return { label: `이후 변경됨 (현재 ${o.currentRevisionNo}번째 버전)`, variant: "destructive" };
}

// STEP 06E-2: version list of one approved entry and restore of an earlier revision (appended as a new revision).
export type KnowledgeVersion = { revisionNo: number; title: string; content: string; minimumRole: string; approvedBy: string; approvedAt: string; restoredFrom: { revisionNo: number; fromRevisionNo: number } | null };
export type KnowledgeVersions = { entryId: string; status: "active" | "archived"; currentRevisionNo: number; categoryName: string | null; revisions: KnowledgeVersion[] };
export function knowledgeRevisionsRequestBody(clientId: string, entryId: string) {
  return { clientId, entryId };
}
export function knowledgeRestoreRequestBody(clientId: string, entryId: string, expectedRevisionNo: number, restoreRevisionNo: number, requestId: string) {
  return { clientId, entryId, expectedRevisionNo, restoreRevisionNo, requestId };
}
export function parseKnowledgeVersions(v: unknown, clientId: string, entryId: string): KnowledgeVersions | null {
  if (!record(v) || v.ok !== true || v.clientId !== clientId || !record(v.entry)) return null;
  const e = v.entry;
  if (e.entryId !== entryId || !(e.status === "active" || e.status === "archived") || !positiveInt(e.currentRevisionNo) || !nullableText(e.categoryName) || !Array.isArray(e.revisions) || e.revisions.length === 0) return null;
  const revisions: KnowledgeVersion[] = [];
  for (const r of e.revisions) {
    if (!record(r) || !positiveInt(r.revisionNo) || !text(r.title) || !text(r.content) || !text(r.minimumRole) || !text(r.approvedBy) || !text(r.approvedAt)) return null;
    let restoredFrom: KnowledgeVersion["restoredFrom"] = null;
    if (r.restoredFrom !== null) {
      if (!record(r.restoredFrom) || !positiveInt(r.restoredFrom.revisionNo) || !positiveInt(r.restoredFrom.fromRevisionNo)) return null;
      restoredFrom = { revisionNo: r.restoredFrom.revisionNo, fromRevisionNo: r.restoredFrom.fromRevisionNo };
    }
    revisions.push({ revisionNo: r.revisionNo, title: r.title, content: r.content, minimumRole: r.minimumRole, approvedBy: r.approvedBy, approvedAt: r.approvedAt, restoredFrom });
  }
  if (!revisions.some(r => r.revisionNo === e.currentRevisionNo)) return null;
  return { entryId, status: e.status, currentRevisionNo: e.currentRevisionNo, categoryName: e.categoryName, revisions };
}
export function parseKnowledgeRestore(v: unknown, clientId: string, entryId: string, expectedRevisionNo: number): { result: "restored" | "already_done"; revisionNo: number } | null {
  if (!record(v) || v.ok !== true || v.clientId !== clientId || v.entryId !== entryId || !(v.result === "restored" || v.result === "already_done") || v.revisionNo !== expectedRevisionNo + 1) return null;
  return { result: v.result, revisionNo: v.revisionNo };
}
const restoreStaleMessages: Record<string, string> = {
  revision: "그 사이에 이 지식이 다른 버전으로 바뀌었습니다. 버전 기록을 다시 조회한 뒤 복원해 주세요.",
  status: "이 지식은 현재 활성 상태가 아니어서 복원할 수 없습니다.",
  category: "이 지식의 카테고리가 현재 활성 상태가 아니어서 복원할 수 없습니다.",
  duplicate: "복원하려는 내용이 다른 승인 지식의 현재 내용과 같습니다. 중복이 생기므로 복원할 수 없습니다.",
};
const restoreBlockMessages: Record<string, string> = {
  revision: "현재 버전보다 이전 버전만 복원할 수 있습니다.",
  same: "선택한 버전이 현재 버전과 내용이 같아 복원할 필요가 없습니다.",
};
export function restoreFailureMessage(v: unknown): string | null {
  if (!record(v) || !text(v.reason)) return null;
  if (v.code === "KNOWLEDGE_RESTORE_STALE" && Object.hasOwn(restoreStaleMessages, v.reason)) return restoreStaleMessages[v.reason];
  if (v.code === "KNOWLEDGE_NOT_RESTORABLE" && Object.hasOwn(restoreBlockMessages, v.reason)) return restoreBlockMessages[v.reason];
  return null;
}
