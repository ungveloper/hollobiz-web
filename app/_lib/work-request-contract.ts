// STEP 09-1: customer work requests (inquiry, booking request, task). Shared by the route, the server and the screen.
// The browser never sends an actor, e-mail or role: the server derives them from the live customer session.
export const workKinds = ["inquiry", "booking", "task"] as const;
export const workStatuses = ["open", "in_progress", "done", "cancelled"] as const;
export type WorkKind = typeof workKinds[number];
export type WorkStatus = typeof workStatuses[number];
export type WorkRole = "owner" | "admin" | "staff";
export const workKindLabels: Record<WorkKind, string> = { inquiry: "문의", booking: "예약 요청", task: "할 일" };
export const workStatusLabels: Record<WorkStatus, string> = { open: "접수", in_progress: "처리 중", done: "완료", cancelled: "취소" };
export const workStatusActionLabels: Record<WorkStatus, string> = { open: "다시 접수로", in_progress: "처리 시작", done: "완료 처리", cancelled: "요청 취소" };
export const workRoleLabels: Record<WorkRole, string> = { owner: "대표 관리자", admin: "일반 관리자", staff: "직원" };
export const WORK_TITLE_MAX = 120, WORK_DETAILS_MAX = 2000, WORK_NOTE_MAX = 500, WORK_PAGE_SIZE = 20;

export type WorkCursor = { createdAt: string; id: string };
export type WorkAction =
  | { action: "list"; clientId: string; status: WorkStatus | null; cursor: WorkCursor | null }
  | { action: "detail"; clientId: string; id: string }
  | { action: "create"; clientId: string; kind: WorkKind; title: string; details: string; dueDate: string | null; requestId: string }
  | { action: "status"; clientId: string; id: string; expectedVersion: string; target: WorkStatus; note: string; requestId: string };
export type WorkListItem = { id: string; kind: WorkKind; title: string; dueDate: string | null; status: WorkStatus; createdByEmail: string; mine: boolean; createdAt: string; updatedAt: string; version: string };
export type WorkCounts = Record<WorkStatus, number>;
export type WorkListPage = { items: WorkListItem[]; nextCursor: WorkCursor | null; counts: WorkCounts };
export type WorkEvent = { actorEmail: string; actorRole: WorkRole; action: "created" | "status_changed"; fromStatus: WorkStatus | null; toStatus: WorkStatus; note: string; createdAt: string };
export type WorkDetail = WorkListItem & { details: string; allowedStatuses: WorkStatus[]; events: WorkEvent[] };

const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const exact = (x: Record<string, unknown>, keys: string[]) => Object.keys(x).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(x, k));
const clientId = (x: unknown): x is string => typeof x === "string" && /^[a-z][a-z0-9_]{0,45}$/.test(x) && !x.startsWith("pg_");
export const validWorkId = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const version = (x: unknown): x is string => typeof x === "string" && /^[1-9][0-9]{0,18}$/.test(x) && BigInt(x) <= BigInt("9223372036854775807");
const kind = (x: unknown): x is WorkKind => typeof x === "string" && (workKinds as readonly string[]).includes(x);
const status = (x: unknown): x is WorkStatus => typeof x === "string" && (workStatuses as readonly string[]).includes(x);
const role = (x: unknown): x is WorkRole => x === "owner" || x === "admin" || x === "staff";
const stamp = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(x) && !Number.isNaN(Date.parse(x.slice(0, 23) + "Z"));
const email = (x: unknown): x is string => typeof x === "string" && x.length >= 3 && x.length <= 254 && x.includes("@") && !/[\s<>]/.test(x);
// Same rules as the table constraints: no control characters except line breaks and tabs in long text.
const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
export function validDueDate(x: unknown): x is string {
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x) || x < "2000-01-01" || x > "2100-12-31") return false;
  const d = new Date(x + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === x;
}
// Normalize what a member typed; null when it cannot be stored as is.
export function normalizeWorkTitle(x: unknown): string | null {
  if (typeof x !== "string") return null;
  const v = x.normalize("NFC").trim();
  return v.length >= 1 && [...v].length <= WORK_TITLE_MAX && !/[\u0000-\u001f\u007f-\u009f]/.test(v) ? v : null;
}
function longText(x: unknown, max: number): string | null {
  if (typeof x !== "string") return null;
  const v = x.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  return [...v].length <= max && !controls.test(v) ? v : null;
}
export const normalizeWorkDetails = (x: unknown) => longText(x, WORK_DETAILS_MAX);
export const normalizeWorkNote = (x: unknown) => longText(x, WORK_NOTE_MAX);

export function parseWorkAction(x: unknown): WorkAction | null {
  if (!obj(x) || !clientId(x.clientId)) return null;
  if (x.action === "list" && exact(x, ["action", "clientId", "status", "cursor"]) && (x.status === null || status(x.status))) {
    let cursor: WorkCursor | null = null;
    if (x.cursor !== null) {
      if (!obj(x.cursor) || !exact(x.cursor, ["createdAt", "id"]) || !stamp(x.cursor.createdAt) || !validWorkId(x.cursor.id)) return null;
      cursor = { createdAt: x.cursor.createdAt, id: x.cursor.id };
    }
    return { action: "list", clientId: x.clientId, status: x.status, cursor };
  }
  if (x.action === "detail" && exact(x, ["action", "clientId", "id"]) && validWorkId(x.id)) return { action: "detail", clientId: x.clientId, id: x.id };
  if (x.action === "create" && exact(x, ["action", "clientId", "kind", "title", "details", "dueDate", "requestId"]) && kind(x.kind) && validWorkId(x.requestId) && (x.dueDate === null || validDueDate(x.dueDate))) {
    const title = normalizeWorkTitle(x.title), details = normalizeWorkDetails(x.details);
    if (title !== null && details !== null) return { action: "create", clientId: x.clientId, kind: x.kind, title, details, dueDate: x.dueDate, requestId: x.requestId };
  }
  if (x.action === "status" && exact(x, ["action", "clientId", "id", "expectedVersion", "target", "note", "requestId"]) && validWorkId(x.id) && version(x.expectedVersion) && status(x.target) && validWorkId(x.requestId)) {
    const note = normalizeWorkNote(x.note);
    if (note !== null) return { action: "status", clientId: x.clientId, id: x.id, expectedVersion: x.expectedVersion, target: x.target, note, requestId: x.requestId };
  }
  return null;
}

const itemKeys = ["id", "kind", "title", "dueDate", "status", "createdByEmail", "mine", "createdAt", "updatedAt", "version"];
function listItem(x: unknown, extra: string[] = []): WorkListItem | null {
  if (!obj(x) || !exact(x, [...itemKeys, ...extra]) || !validWorkId(x.id) || !kind(x.kind) || normalizeWorkTitle(x.title) !== x.title || !(x.dueDate === null || validDueDate(x.dueDate)) || !status(x.status) || !email(x.createdByEmail) || typeof x.mine !== "boolean" || !stamp(x.createdAt) || !stamp(x.updatedAt) || !version(x.version)) return null;
  return { id: x.id, kind: x.kind, title: x.title as string, dueDate: x.dueDate as string | null, status: x.status, createdByEmail: x.createdByEmail, mine: x.mine, createdAt: x.createdAt, updatedAt: x.updatedAt, version: x.version };
}
function counts(x: unknown): WorkCounts | null {
  if (!obj(x) || !exact(x, [...workStatuses])) return null;
  const result = {} as WorkCounts;
  for (const s of workStatuses) { const n = x[s]; if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) return null; result[s] = n; }
  return result;
}
// Database result of list_work_requests_v1, also the route's response body. Strict: one bad row rejects the page.
export function parseWorkListResult(x: unknown, filter: WorkStatus | null, limit: number): WorkListPage | null {
  if (!obj(x) || !exact(x, ["status", "items", "hasMore", "counts"]) || x.status !== "ok" || !Array.isArray(x.items) || typeof x.hasMore !== "boolean" || x.items.length > limit) return null;
  const c = counts(x.counts);
  if (!c) return null;
  const items: WorkListItem[] = [], seen = new Set<string>();
  for (const raw of x.items) {
    const item = listItem(raw);
    if (!item || seen.has(item.id) || (filter !== null && item.status !== filter)) return null;
    const last = items[items.length - 1];
    if (last && (item.createdAt > last.createdAt || (item.createdAt === last.createdAt && item.id >= last.id))) return null;
    seen.add(item.id); items.push(item);
  }
  const tail = items[items.length - 1];
  if (x.hasMore && (!tail || items.length !== limit)) return null;
  return { items, nextCursor: x.hasMore && tail ? { createdAt: tail.createdAt, id: tail.id } : null, counts: c };
}
function event(x: unknown): WorkEvent | null {
  if (!obj(x) || !exact(x, ["actorEmail", "actorRole", "action", "fromStatus", "toStatus", "note", "createdAt"]) || !email(x.actorEmail) || !role(x.actorRole) || (x.action !== "created" && x.action !== "status_changed") || !status(x.toStatus) || !(x.fromStatus === null || status(x.fromStatus)) || typeof x.note !== "string" || normalizeWorkNote(x.note) !== x.note || !stamp(x.createdAt)) return null;
  if (x.action === "created" ? x.fromStatus !== null || x.toStatus !== "open" : x.fromStatus === null || x.fromStatus === x.toStatus) return null;
  return { actorEmail: x.actorEmail, actorRole: x.actorRole, action: x.action, fromStatus: x.fromStatus as WorkStatus | null, toStatus: x.toStatus, note: x.note, createdAt: x.createdAt };
}
export function parseWorkDetail(x: unknown, id: string): WorkDetail | null {
  if (!obj(x)) return null;
  const item = listItem(x, ["details", "allowedStatuses", "events"]);
  if (!item || item.id !== id || typeof x.details !== "string" || normalizeWorkDetails(x.details) !== x.details || !Array.isArray(x.allowedStatuses) || !Array.isArray(x.events) || x.events.length < 1 || x.events.length > 200) return null;
  const allowed: WorkStatus[] = [];
  for (const s of x.allowedStatuses) { if (!status(s) || s === item.status || allowed.includes(s)) return null; allowed.push(s); }
  const events: WorkEvent[] = [];
  for (const raw of x.events) { const e = event(raw); if (!e) return null; events.push(e); }
  if (events[0].action !== "created" || events.slice(1).some(e => e.action !== "status_changed") || events[events.length - 1].toStatus !== item.status) return null;
  return { ...item, details: x.details, allowedStatuses: allowed, events };
}
export type WorkReadResult = { status: "ok"; detail: WorkDetail } | { status: "not_found" } | { status: "too_large" };
export function parseWorkReadResult(x: unknown, id: string): WorkReadResult | null {
  if (!obj(x)) return null;
  if (x.status === "not_found" && exact(x, ["status"])) return { status: "not_found" };
  if (x.status === "too_large" && exact(x, ["status"])) return { status: "too_large" };
  if (x.status !== "ok" || !exact(x, ["status", "request"])) return null;
  const detail = parseWorkDetail(x.request, id);
  return detail ? { status: "ok", detail } : null;
}
export type WorkCreateResult = { status: "ok"; result: "created" | "already_done"; id: string } | { status: "limit" };
export function parseWorkCreateResult(x: unknown): WorkCreateResult | null {
  if (!obj(x)) return null;
  if (x.status === "limit" && exact(x, ["status"])) return { status: "limit" };
  if (x.status === "ok" && exact(x, ["status", "result", "id"]) && (x.result === "created" || x.result === "already_done") && validWorkId(x.id)) return { status: "ok", result: x.result, id: x.id };
  return null;
}
export type WorkStatusResult =
  | { status: "ok"; result: "changed" | "already_done"; newStatus: WorkStatus; version: string }
  | { status: "stale"; currentVersion: string; currentStatus: WorkStatus }
  | { status: "not_found" } | { status: "not_allowed" };
export function parseWorkStatusResult(x: unknown, target: WorkStatus): WorkStatusResult | null {
  if (!obj(x)) return null;
  if (x.status === "not_found" && exact(x, ["status"])) return { status: "not_found" };
  if (x.status === "not_allowed" && exact(x, ["status"])) return { status: "not_allowed" };
  if (x.status === "stale" && exact(x, ["status", "currentVersion", "currentStatus"]) && version(x.currentVersion) && status(x.currentStatus)) return { status: "stale", currentVersion: x.currentVersion, currentStatus: x.currentStatus };
  if (x.status === "ok" && exact(x, ["status", "result", "newStatus", "version"]) && (x.result === "changed" || x.result === "already_done") && x.newStatus === target && version(x.version)) return { status: "ok", result: x.result, newStatus: target, version: x.version };
  return null;
}

export const workErrorMessages: Record<string, string> = {
  UNAUTHORIZED: "로그인이 만료되었습니다. 다시 로그인해 주세요.",
  ACCESS_DENIED: "업무 요청을 볼 수 있는 권한이 없습니다.",
  CLIENT_NOT_READY: "아직 업무 기능을 사용할 수 없는 고객사입니다. 홀로기업에 문의해 주세요.",
  INVALID_REQUEST: "입력한 내용을 확인해 주세요.",
  WORK_NOT_FOUND: "요청을 찾을 수 없습니다. 목록을 새로고침해 주세요.",
  WORK_STALE: "다른 사람이 먼저 처리했습니다. 최신 상태를 불러왔으니 다시 확인해 주세요.",
  WORK_NOT_ALLOWED: "이 요청의 상태를 바꿀 권한이 없습니다.",
  WORK_LIMIT: "처리 중인 요청이 너무 많습니다. 끝난 요청을 먼저 완료 처리해 주세요.",
  WORK_TOO_LARGE: "처리 기록이 너무 많아 표시할 수 없습니다.",
  WORK_UNAVAILABLE: "지금은 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.",
  REQUEST_TOO_LARGE: "입력한 내용이 너무 깁니다.",
};
export const workErrorMessage = (code: unknown, fallback: string) => typeof code === "string" && workErrorMessages[code] ? workErrorMessages[code] : fallback;

// Route responses as the screen receives them. Same strict checks as the server applies to database results.
export function parseWorkListResponse(x: unknown, clientIdValue: string, filter: WorkStatus | null): WorkListPage | null {
  if (!obj(x) || !exact(x, ["ok", "clientId", "role", "items", "nextCursor", "counts"]) || x.ok !== true || x.clientId !== clientIdValue || !role(x.role)) return null;
  const page = parseWorkListResult({ status: "ok", items: x.items, hasMore: x.nextCursor !== null, counts: x.counts }, filter, WORK_PAGE_SIZE);
  if (!page || JSON.stringify(page.nextCursor) !== JSON.stringify(x.nextCursor)) return null;
  return page;
}
export function parseWorkDetailResponse(x: unknown, clientIdValue: string, id: string): WorkDetail | null {
  if (!obj(x) || !exact(x, ["ok", "clientId", "role", "request"]) || x.ok !== true || x.clientId !== clientIdValue || !role(x.role)) return null;
  return parseWorkDetail(x.request, id);
}
export function formatWorkTime(utc: string) {
  const n = Date.parse(utc);
  if (!Number.isFinite(n)) return utc;
  return new Date(n).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}
export function formatWorkDate(day: string) {
  const [y, m, d] = day.split("-");
  return `${y}. ${Number(m)}. ${Number(d)}.`;
}
