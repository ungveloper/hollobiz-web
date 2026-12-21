"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AdminDataSkeleton } from "@/app/_components/admin-data-skeleton";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/app/_shadcn/components/ui/alert-dialog";
import { Badge } from "@/app/_shadcn/components/ui/badge";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Input } from "@/app/_shadcn/components/ui/input";
import { Label } from "@/app/_shadcn/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/app/_shadcn/components/ui/sheet";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { Textarea } from "@/app/_shadcn/components/ui/textarea";
import {
  formatWorkDate, formatWorkTime, normalizeWorkDetails, normalizeWorkNote, normalizeWorkTitle, parseWorkDetailResponse, parseWorkListResponse, validDueDate, workErrorMessage,
  workKindLabels, workKinds, workRoleLabels, workStatusActionLabels, workStatusLabels, workStatuses,
  WORK_DETAILS_MAX, WORK_NOTE_MAX, WORK_TITLE_MAX, type WorkCounts, type WorkCursor, type WorkDetail, type WorkKind, type WorkListItem, type WorkRole, type WorkStatus,
} from "@/app/_lib/work-request-contract";

export type WorkBoardClient = { clientId: string; displayName: string; role: WorkRole };
type Filter = WorkStatus | null;
const statusVariant: Record<WorkStatus, "default" | "secondary" | "outline" | "destructive"> = { open: "default", in_progress: "secondary", done: "outline", cancelled: "destructive" };
const length = (s: string) => [...s].length;

async function post(body: unknown, signal?: AbortSignal) {
  const response = await fetch("/api/client/work-requests", { method: "POST", cache: "no-store", credentials: "same-origin", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result: unknown = await response.json().catch(() => null);
  return { response, result, code: (result as { code?: unknown } | null)?.code };
}

// STEP 09-1: work requests of one customer. Everything shown comes from the API and is rendered as text only.
export default function ClientWorkBoard({ clients, initialClientId }: { clients: WorkBoardClient[]; initialClientId: string }) {
  const [clientId, setClientId] = useState(initialClientId);
  const client = clients.find(c => c.clientId === clientId) ?? clients[0];
  const [filter, setFilter] = useState<Filter>(null);
  const [rows, setRows] = useState<WorkListItem[]>([]);
  const [counts, setCounts] = useState<WorkCounts | null>(null);
  const [cursor, setCursor] = useState<WorkCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const listRequest = useRef<AbortController | null>(null);

  const load = useCallback(async (id: string, f: Filter, after: WorkCursor | null) => {
    listRequest.current?.abort();
    const ac = new AbortController();
    listRequest.current = ac;
    if (after) setMore(true); else { setLoading(true); setRows([]); setCursor(null); }
    setError("");
    try {
      const { response, result, code } = await post({ action: "list", clientId: id, status: f, cursor: after }, ac.signal);
      if (ac.signal.aborted) return;
      const page = response.ok ? parseWorkListResponse(result, id, f) : null;
      if (!page) { setError(workErrorMessage(code, "요청 목록을 불러오지 못했습니다. 다시 시도해 주세요.")); return; }
      setRows(current => {
        if (!after) return page.items;
        const seen = new Set(current.map(r => r.id));
        return [...current, ...page.items.filter(r => !seen.has(r.id))];
      });
      setCursor(page.nextCursor);
      setCounts(page.counts);
    } catch { if (!ac.signal.aborted) setError("연결하지 못했습니다. 다시 시도해 주세요."); }
    finally { if (listRequest.current === ac) { setLoading(false); setMore(false); } }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(clientId, filter, null), 0);
    return () => { clearTimeout(timer); listRequest.current?.abort(); };
  }, [clientId, filter, load]);
  const refresh = useCallback(() => load(clientId, filter, null), [clientId, filter, load]);
  const total = counts ? workStatuses.reduce((n, s) => n + counts[s], 0) : null;

  return <main className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-6 sm:py-8">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <Link href="/client" className="text-sm text-muted-foreground hover:text-foreground">← 고객사 홈</Link>
        <h1 className="mt-1 text-xl font-semibold">업무 요청</h1>
        <p className="text-sm text-muted-foreground">문의, 예약 요청, 할 일을 남기고 처리 상태를 함께 확인해요.</p>
      </div>
      <Button onClick={() => setCreateOpen(true)}>새 요청</Button>
    </div>
    {clients.length > 1 && <div className="flex flex-wrap gap-1" role="group" aria-label="고객사 선택">
      {clients.map(c => <Button key={c.clientId} size="sm" variant={c.clientId === clientId ? "default" : "outline"} aria-pressed={c.clientId === clientId} onClick={() => { setClientId(c.clientId); setSelected(null); }}>{c.displayName}</Button>)}
    </div>}
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><span className="font-medium text-foreground">{client.displayName}</span><Badge variant="secondary">{workRoleLabels[client.role]}</Badge>
      <span>{client.role === "staff" ? "요청을 남기고, 내가 남긴 접수 요청은 취소할 수 있어요." : "모든 요청의 처리 상태를 바꿀 수 있어요."}</span></div>
    <div className="flex flex-wrap gap-1" role="group" aria-label="상태로 보기">
      {([null, ...workStatuses] as Filter[]).map(s => {
        const n = counts ? (s === null ? total : counts[s]) : null;
        return <Button key={s ?? "all"} size="sm" variant={filter === s ? "default" : "outline"} aria-pressed={filter === s} onClick={() => setFilter(s)}>
          {s === null ? "전체" : workStatusLabels[s]}{n !== null && <span className="tabular-nums opacity-70">{n}</span>}
        </Button>;
      })}
    </div>
    {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
    {error && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center justify-between gap-2"><span>{error}</span><Button size="sm" variant="outline" onClick={() => void refresh()}>다시 시도</Button></AlertDescription></Alert>}
    <section aria-busy={loading} aria-label="요청 목록" className="grid gap-2">
      {loading ? Array.from({ length: 4 }, (_, i) => <div key={i} className="grid gap-2 rounded-lg border p-3 sm:p-4"><div className="flex gap-2"><AdminDataSkeleton className="h-5 w-14" /><AdminDataSkeleton className="h-5 w-12" /></div><AdminDataSkeleton className="h-5 w-3/5" /><AdminDataSkeleton className="h-4 w-2/5" /></div>)
        : !error && rows.length === 0 ? <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{filter === null ? "아직 등록된 요청이 없어요. ‘새 요청’으로 첫 요청을 남겨 보세요." : `${workStatusLabels[filter]} 상태인 요청이 없어요.`}</div>
        : rows.map(r => <button key={r.id} type="button" onClick={() => setSelected(r.id)} className="grid gap-1.5 rounded-lg border p-3 text-left transition-colors hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none sm:p-4">
          <span className="flex flex-wrap items-center gap-1.5"><Badge variant={statusVariant[r.status]}>{workStatusLabels[r.status]}</Badge><Badge variant="outline">{workKindLabels[r.kind]}</Badge>{r.mine && <span className="text-xs text-muted-foreground">내 요청</span>}</span>
          <span className="font-medium break-words">{r.title}</span>
          <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground"><span className="break-all">{r.createdByEmail}</span><span>{formatWorkTime(r.createdAt)} 등록</span>{r.dueDate && <span>희망일 {formatWorkDate(r.dueDate)}</span>}</span>
        </button>)}
      {!loading && cursor && <Button variant="outline" disabled={more} onClick={() => void load(clientId, filter, cursor)}>{more ? <><Spinner />불러오는 중</> : "더 보기"}</Button>}
    </section>
    <CreateSheet open={createOpen} onOpenChange={setCreateOpen} client={client} onCreated={id => { setNotice("요청을 등록했어요."); setFilter(null); void load(clientId, null, null); setSelected(id); }} />
    <DetailSheet clientId={clientId} id={selected} onClose={() => setSelected(null)} onChanged={message => { setNotice(message); void refresh(); }} />
  </main>;
}

function CreateSheet({ open, onOpenChange, client, onCreated }: { open: boolean; onOpenChange: (v: boolean) => void; client: WorkBoardClient; onCreated: (id: string) => void }) {
  const [kind, setKind] = useState<WorkKind>("inquiry");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // One request ID per form: a retry after a lost answer replays instead of creating the request twice.
  const requestId = useRef<string | null>(null);
  const inflight = useRef(false);
  function reset() { setKind("inquiry"); setTitle(""); setDetails(""); setDueDate(""); setError(""); requestId.current = null; }
  function change(next: boolean) { if (inflight.current) return; if (!next) reset(); onOpenChange(next); }
  const t = normalizeWorkTitle(title), d = normalizeWorkDetails(details), dateOk = dueDate === "" || validDueDate(dueDate);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inflight.current || t === null || d === null || !dateOk) return;
    inflight.current = true; setBusy(true); setError("");
    requestId.current ??= crypto.randomUUID();
    try {
      const { response, result, code } = await post({ action: "create", clientId: client.clientId, kind, title: t, details: d, dueDate: dueDate || null, requestId: requestId.current });
      const id = (result as { id?: unknown } | null)?.id;
      if (!response.ok || typeof id !== "string") { setError(workErrorMessage(code, "등록하지 못했습니다. 다시 시도해 주세요.")); return; }
      inflight.current = false; reset(); onOpenChange(false); onCreated(id);
    } catch { setError("연결이 끊겼습니다. 같은 내용으로 다시 등록하면 한 번만 저장돼요."); }
    finally { inflight.current = false; setBusy(false); }
  }
  return <Sheet open={open} onOpenChange={change}>
    <SheetContent side="right" className="data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-xl">
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <SheetHeader><SheetTitle>새 요청</SheetTitle><SheetDescription>{client.displayName}의 업무 요청으로 등록돼요.</SheetDescription></SheetHeader>
        <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-4 pb-4">
          <div className="grid gap-2"><span className="text-sm font-medium">종류</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="요청 종류">{workKinds.map(k => <Button key={k} type="button" size="sm" variant={kind === k ? "default" : "outline"} aria-pressed={kind === k} disabled={busy} onClick={() => setKind(k)}>{workKindLabels[k]}</Button>)}</div>
          </div>
          <div className="grid gap-2"><div className="flex items-center justify-between"><Label htmlFor="work-title">제목</Label><span className="text-xs text-muted-foreground tabular-nums">{length(title.trim())}/{WORK_TITLE_MAX}</span></div>
            <Input id="work-title" value={title} maxLength={WORK_TITLE_MAX + 10} disabled={busy} placeholder="예: 다음 주 화요일 단체 예약 문의" onChange={e => setTitle(e.target.value)} aria-invalid={title !== "" && t === null} required /></div>
          <div className="grid gap-2"><div className="flex items-center justify-between"><Label htmlFor="work-details">내용 <span className="font-normal text-muted-foreground">(선택)</span></Label><span className="text-xs text-muted-foreground tabular-nums">{length(details.trim())}/{WORK_DETAILS_MAX}</span></div>
            <Textarea id="work-details" value={details} disabled={busy} rows={6} className="max-h-72" placeholder="처리할 사람이 알아야 할 내용을 적어 주세요." onChange={e => setDetails(e.target.value)} aria-invalid={d === null} /></div>
          <div className="grid gap-2"><Label htmlFor="work-due">희망 날짜 <span className="font-normal text-muted-foreground">(선택)</span></Label>
            <Input id="work-due" type="date" min="2000-01-01" max="2100-12-31" value={dueDate} disabled={busy} onChange={e => setDueDate(e.target.value)} aria-invalid={!dateOk} className="w-full sm:w-48" /></div>
          <Alert><AlertDescription>고객 연락처, 진료·건강 정보, 주민등록번호 같은 민감한 개인정보는 적지 말아 주세요.</AlertDescription></Alert>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        </div>
        <SheetFooter className="flex-row justify-end border-t"><Button type="button" variant="outline" disabled={busy} onClick={() => change(false)}>닫기</Button><Button type="submit" disabled={busy || t === null || d === null || !dateOk}>{busy ? <><Spinner />등록 중</> : "요청 등록"}</Button></SheetFooter>
      </form>
    </SheetContent>
  </Sheet>;
}

function DetailSheet({ clientId, id, onClose, onChanged }: { clientId: string; id: string | null; onClose: () => void; onChanged: (message: string) => void }) {
  const [detail, setDetail] = useState<WorkDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<WorkStatus | null>(null);
  const [confirm, setConfirm] = useState<WorkStatus | null>(null);
  const request = useRef<AbortController | null>(null);
  const inflight = useRef(false);
  const read = useCallback(async (target: string, keepError = false) => {
    request.current?.abort();
    const ac = new AbortController();
    request.current = ac;
    setLoading(true); if (!keepError) setError("");
    try {
      const { response, result, code } = await post({ action: "detail", clientId, id: target }, ac.signal);
      if (ac.signal.aborted) return;
      const d = response.ok ? parseWorkDetailResponse(result, clientId, target) : null;
      if (!d) { setDetail(null); setError(workErrorMessage(code, "요청 내용을 불러오지 못했습니다.")); return; }
      setDetail(d);
    } catch { if (!ac.signal.aborted) setError("연결하지 못했습니다. 다시 시도해 주세요."); }
    finally { if (request.current === ac) setLoading(false); }
  }, [clientId]);
  useEffect(() => {
    // Defer so the request starts after the sheet opens; a new request clears the previous one first.
    const timer = setTimeout(() => { setDetail(null); setNote(""); setConfirm(null); if (id) void read(id); }, 0);
    return () => { clearTimeout(timer); request.current?.abort(); };
  }, [id, read]);
  const n = normalizeWorkNote(note);
  async function change(target: WorkStatus) {
    if (!detail || inflight.current || n === null) return;
    inflight.current = true; setBusy(target); setError(""); setConfirm(null);
    try {
      const { response, code } = await post({ action: "status", clientId, id: detail.id, expectedVersion: detail.version, target, note: n, requestId: crypto.randomUUID() });
      if (!response.ok) {
        setError(workErrorMessage(code, "상태를 바꾸지 못했습니다. 다시 시도해 주세요."));
        if (code === "WORK_STALE" || code === "WORK_NOT_ALLOWED") { void read(detail.id, true); onChanged("요청 상태가 바뀌어 목록을 새로 불러왔어요."); }
        return;
      }
      setNote("");
      onChanged(`‘${detail.title}’ 요청을 ${workStatusLabels[target]} 상태로 바꿨어요.`);
      await read(detail.id);
    } catch { setError("연결이 끊겼습니다. 새로고침해서 상태를 확인해 주세요."); }
    finally { inflight.current = false; setBusy(null); }
  }
  return <Sheet open={id !== null} onOpenChange={open => { if (!open && !inflight.current) onClose(); }}>
    <SheetContent side="right" className="data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-xl">
      <SheetHeader><SheetTitle className="break-words pr-8">{detail?.title ?? "요청 내용"}</SheetTitle><SheetDescription>{detail ? `${workKindLabels[detail.kind]} · ${formatWorkTime(detail.createdAt)} 등록` : "요청 내용과 처리 기록"}</SheetDescription></SheetHeader>
      <div aria-busy={loading} className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto px-4 pb-4">
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {loading && !detail ? <div className="grid gap-3"><AdminDataSkeleton className="h-5 w-24" /><AdminDataSkeleton className="h-20 w-full" /><AdminDataSkeleton className="h-4 w-1/2" /><AdminDataSkeleton className="h-16 w-full" /></div>
          : detail && <>
            <div className="flex flex-wrap items-center gap-1.5"><Badge variant={statusVariant[detail.status]}>{workStatusLabels[detail.status]}</Badge><Badge variant="outline">{workKindLabels[detail.kind]}</Badge>{detail.mine && <span className="text-xs text-muted-foreground">내 요청</span>}</div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">요청자</dt><dd className="break-all">{detail.createdByEmail}</dd>
              <dt className="text-muted-foreground">희망 날짜</dt><dd>{detail.dueDate ? formatWorkDate(detail.dueDate) : "없음"}</dd>
              <dt className="text-muted-foreground">마지막 변경</dt><dd>{formatWorkTime(detail.updatedAt)}</dd>
            </dl>
            <section className="grid gap-2"><h3 className="text-sm font-medium">내용</h3>
              {detail.details ? <p className="rounded-lg bg-muted/50 p-3 text-sm whitespace-pre-wrap break-words">{detail.details}</p> : <p className="text-sm text-muted-foreground">적힌 내용이 없어요.</p>}</section>
            {detail.allowedStatuses.length > 0 && <section className="grid gap-2 rounded-lg border p-3"><h3 className="text-sm font-medium">처리하기</h3>
              <div className="grid gap-1.5"><div className="flex items-center justify-between"><Label htmlFor="work-note" className="font-normal text-muted-foreground">처리 메모 (선택)</Label><span className="text-xs text-muted-foreground tabular-nums">{length(note.trim())}/{WORK_NOTE_MAX}</span></div>
                <Textarea id="work-note" value={note} rows={2} className="max-h-40" disabled={busy !== null} placeholder="예: 고객에게 전화로 안내함" onChange={e => setNote(e.target.value)} aria-invalid={n === null} /></div>
              <div className="flex flex-wrap gap-2">{detail.allowedStatuses.map(s => <Button key={s} size="sm" variant={s === "cancelled" ? "destructive" : s === "done" ? "default" : "outline"} disabled={busy !== null || n === null} onClick={() => s === "cancelled" ? setConfirm(s) : void change(s)}>{busy === s ? <><Spinner />처리 중</> : workStatusActionLabels[s]}</Button>)}</div>
            </section>}
            <section className="grid gap-2"><h3 className="text-sm font-medium">처리 기록</h3>
              <ol className="grid gap-2">{detail.events.map((e, i) => <li key={i} className="grid gap-0.5 border-l-2 pl-3 text-sm">
                <span>{e.action === "created" ? "요청 등록" : `${workStatusLabels[e.fromStatus ?? "open"]} → ${workStatusLabels[e.toStatus]}`}</span>
                <span className="text-xs text-muted-foreground break-all">{e.actorEmail} · {workRoleLabels[e.actorRole]} · {formatWorkTime(e.createdAt)}</span>
                {e.note && <span className="text-sm whitespace-pre-wrap break-words text-muted-foreground">{e.note}</span>}
              </li>)}</ol></section>
          </>}
      </div>
      <SheetFooter className="flex-row justify-end border-t"><Button variant="outline" disabled={busy !== null} onClick={onClose}>닫기</Button></SheetFooter>
    </SheetContent>
    <AlertDialog open={confirm !== null} onOpenChange={open => { if (!open) setConfirm(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>요청을 취소할까요?</AlertDialogTitle><AlertDialogDescription>취소한 요청은 목록과 처리 기록에 그대로 남아요. 관리자는 나중에 다시 접수로 돌릴 수 있어요.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>돌아가기</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={() => void change("cancelled")}>요청 취소</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </Sheet>;
}
