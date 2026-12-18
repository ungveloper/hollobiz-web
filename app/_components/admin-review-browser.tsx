"use client";

import AdminContent from "@/app/_components/admin-content";
import { AdminDataSkeleton } from "@/app/_components/admin-data-skeleton";
import AdminReviewHistorySheet from "@/app/_components/admin-review-history-sheet";
import AdminReviewSheet from "@/app/_components/admin-review-sheet";
import {
  actorLabel, appendHistoryPage, appendPage, formatKst, historyRequestBody, historyResultLabels, label, parseHistoryPage, parseQueuePage, queueRequestBody,
  reviewClients, reviewErrorMessage, reviewKindLabels, reviewModeLabels, reviewStatusLabels, shortId,
  type ReviewHistoryCursor, type ReviewHistoryRow, type ReviewViewClient, type ReviewViewCursor, type ReviewViewKind, type ReviewViewMode, type ReviewViewRow,
} from "@/app/_lib/admin-review-view";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Badge } from "@/app/_shadcn/components/ui/badge";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/_shadcn/components/ui/card";
import { Label } from "@/app/_shadcn/components/ui/label";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/_shadcn/components/ui/table";
import { useCallback, useEffect, useRef, useState } from "react";

const clientStatusLabels: Record<string, string> = { provisioning: "설치 진행", active: "활성", suspended: "중지", failed: "오류" };
const kinds: ReviewViewKind[] = ["proposal", "overflow"];
const modes: ReviewViewMode[] = ["queue", "history"];

async function post(url: string, body: unknown, signal?: AbortSignal) {
  const response = await fetch(url, {
    method: "POST", cache: "no-store", credentials: "same-origin", signal,
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result: unknown = await response.json().catch(() => null);
  return { response, result };
}

// STEP 06C list, STEP 06D approve/edit/reject/handled actions in the detail sheet, STEP 06E-1 read-only decision history.
export default function AdminReviewBrowser({ me }: { me: string | null }) {
  const [clients, setClients] = useState<ReviewViewClient[]>([]);
  const [clientsLoading, setClientsLoading] = useState(true);
  const [clientId, setClientId] = useState("");
  const [kind, setKind] = useState<ReviewViewKind>("proposal");
  const [mode, setMode] = useState<ReviewViewMode>("queue");
  const [rows, setRows] = useState<ReviewViewRow[]>([]);
  const [cursor, setCursor] = useState<ReviewViewCursor | null>(null);
  const [historyRows, setHistoryRows] = useState<ReviewHistoryRow[]>([]);
  const [historyCursor, setHistoryCursor] = useState<ReviewHistoryCursor | null>(null);
  const [selectedHistory, setSelectedHistory] = useState<{ clientId: string; clientName: string; kind: ReviewViewKind; row: ReviewHistoryRow } | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [moreLoading, setMoreLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<{ clientId: string; clientName: string; kind: ReviewViewKind; row: ReviewViewRow } | null>(null);
  const listRequest = useRef<AbortController | null>(null);

  const loadClients = useCallback(async () => {
    setClientsLoading(true); setError("");
    try {
      const { response, result } = await post("/api/admin/clients", { action: "list" });
      const ok = response.ok && !!result && typeof result === "object" && (result as { ok?: unknown }).ok === true;
      if (!ok) { setError(reviewErrorMessage((result as { code?: unknown } | null)?.code, "고객사 목록을 불러오지 못했습니다.")); return; }
      const list = reviewClients((result as { clients?: unknown }).clients);
      setClients(list);
      setClientId(current => list.some(c => c.id === current) ? current : (list.find(c => c.status === "active") ?? list[0])?.id ?? "");
    } catch { setError("고객사 목록을 불러오지 못했습니다."); }
    finally { setClientsLoading(false); }
  }, []);

  const loadPage = useCallback(async (id: string, k: ReviewViewKind, after: ReviewViewCursor | null) => {
    listRequest.current?.abort();
    const ac = new AbortController();
    listRequest.current = ac;
    if (after) setMoreLoading(true); else { setListLoading(true); setRows([]); setCursor(null); setLoaded(false); }
    setError("");
    try {
      const { response, result } = await post("/api/admin/review-queue", queueRequestBody(id, k, after), ac.signal);
      if (ac.signal.aborted) return;
      if (!response.ok) { setError(reviewErrorMessage((result as { code?: unknown } | null)?.code, "검토 목록을 불러오지 못했습니다.")); return; }
      const page = parseQueuePage(result, id, k);
      if (!page) { setError("검토 목록 응답을 확인할 수 없습니다. 다시 시도해 주세요."); return; }
      setRows(current => after ? appendPage(current, page.items) : page.items);
      setCursor(page.nextCursor);
      setLoaded(true);
    } catch {
      if (!ac.signal.aborted) setError("검토 목록을 불러오지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (listRequest.current === ac) { setListLoading(false); setMoreLoading(false); }
    }
  }, []);

  const loadHistory = useCallback(async (id: string, k: ReviewViewKind, after: ReviewHistoryCursor | null) => {
    listRequest.current?.abort();
    const ac = new AbortController();
    listRequest.current = ac;
    if (after) setMoreLoading(true); else { setListLoading(true); setHistoryRows([]); setHistoryCursor(null); setLoaded(false); }
    setError("");
    try {
      const { response, result } = await post("/api/admin/review-history", historyRequestBody(id, k, after), ac.signal);
      if (ac.signal.aborted) return;
      if (!response.ok) { setError(reviewErrorMessage((result as { code?: unknown } | null)?.code, "처리 이력을 불러오지 못했습니다.")); return; }
      const page = parseHistoryPage(result, id, k);
      if (!page) { setError("처리 이력 응답을 확인할 수 없습니다. 다시 시도해 주세요."); return; }
      setHistoryRows(current => after ? appendHistoryPage(current, page.items) : page.items);
      setHistoryCursor(page.nextCursor);
      setLoaded(true);
    } catch {
      if (!ac.signal.aborted) setError("처리 이력을 불러오지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (listRequest.current === ac) { setListLoading(false); setMoreLoading(false); }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void loadClients(), 0);
    return () => clearTimeout(timer);
  }, [loadClients]);
  useEffect(() => {
    if (!clientId) return;
    const timer = setTimeout(() => void (mode === "history" ? loadHistory(clientId, kind, null) : loadPage(clientId, kind, null)), 0);
    return () => { clearTimeout(timer); listRequest.current?.abort(); };
  }, [clientId, kind, mode, loadPage, loadHistory]);

  const busy = clientsLoading || listLoading || moreLoading;
  const client = clients.find(c => c.id === clientId);
  async function refresh() {
    await loadClients();
    if (clientId) await (mode === "history" ? loadHistory(clientId, kind, null) : loadPage(clientId, kind, null));
  }
  const listTitle = mode === "history" ? `${reviewKindLabels[kind]} 처리 이력` : `${reviewKindLabels[kind]} 목록`;
  const empty = mode === "history" ? historyRows.length === 0 : rows.length === 0;

  return (
    <AdminContent
      id="admin-reviews"
      title="학습 검토"
      headerAction={
        <Button type="button" variant="outline" disabled={busy} onClick={() => void refresh()}>
          {(clientsLoading || listLoading) && <Spinner aria-hidden="true" />}
          새로고침
        </Button>
      }
    >
      <div className="space-y-6 pb-8">
        <p className="text-sm text-muted-foreground">
          AI가 대화에서 만든 학습 제안과, 비교 한도를 넘어 자동 분류하지 않은 원문을 조회합니다. 상세 화면에서 제안을 승인(필요하면 내용 수정 후 승인)하거나 반려하고, 원문을 처리 완료할 수 있습니다. ‘처리 이력’에서는 이미 처리한 항목과 실제로 반영된 지식을 확인합니다.
        </p>
        {notice && (
          <Alert>
            <AlertDescription role="status">{notice}</AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Card>
          <CardHeader><CardTitle>조회 조건</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-3">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="review-client">고객사</Label>
              {clientsLoading && clients.length === 0 ? <AdminDataSkeleton className="h-9 w-full" /> : (
                <select
                  id="review-client"
                  value={clientId}
                  onChange={e => { setNotice(""); setClientId(e.target.value); }}
                  disabled={busy || clients.length === 0}
                  className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                >
                  {clients.length === 0 && <option value="">조회 가능한 고객사가 없습니다</option>}
                  {clients.map(c => <option key={c.id} value={c.id}>{c.name} ({c.id}) · {label(clientStatusLabels, c.status)}</option>)}
                </select>
              )}
            </div>
            <div className="grid min-w-0 gap-2">
              <span className="text-sm font-medium" id="review-mode-label">보기</span>
              <div className="flex gap-1" role="group" aria-labelledby="review-mode-label">
                {modes.map(m => (
                  <Button key={m} type="button" variant={mode === m ? "default" : "outline"} aria-pressed={mode === m} disabled={busy} onClick={() => { setNotice(""); setMode(m); }}>
                    {reviewModeLabels[m]}
                  </Button>
                ))}
              </div>
            </div>
            <div className="grid min-w-0 gap-2">
              <span className="text-sm font-medium" id="review-kind-label">종류</span>
              <div className="flex gap-1" role="group" aria-labelledby="review-kind-label">
                {kinds.map(k => (
                  <Button key={k} type="button" variant={kind === k ? "default" : "outline"} aria-pressed={kind === k} disabled={busy} onClick={() => { setNotice(""); setKind(k); }}>
                    {reviewKindLabels[k]}
                  </Button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>{listTitle}</CardTitle></CardHeader>
          <CardContent className="grid gap-4">
            <span role="status" className="sr-only">{listLoading ? `${listTitle}을 불러오는 중입니다.` : ""}</span>
            {!clientId && !clientsLoading ? (
              <p className="text-sm text-muted-foreground">고객사를 선택해 주세요.</p>
            ) : !listLoading && loaded && empty ? (
              <p className="text-sm text-muted-foreground">{mode === "history" ? "처리한 항목이 없습니다." : "검토할 항목이 없습니다."}</p>
            ) : !listLoading && !loaded ? (
              <p className="text-sm text-muted-foreground">목록을 불러오지 못했습니다.</p>
            ) : mode === "history" ? (
              <Table aria-label={listTitle} aria-busy={listLoading}>
                <TableHeader>
                  <TableRow>
                    {["처리 시각 (한국)", "결과", "처리자", kind === "proposal" ? "항목" : "원문 ID", "상세"].map((x, i) => (
                      <TableHead key={x} scope="col" className={["min-w-40", "min-w-20", "min-w-28", "min-w-16", "min-w-16"][i]}>{x}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {listLoading ? Array.from({ length: 2 }, (_, i) => (
                    <TableRow key={`loading-${i}`} aria-hidden="true">
                      <TableCell><AdminDataSkeleton className="h-5 w-36" /></TableCell>
                      <TableCell><AdminDataSkeleton className="h-5 w-16 rounded-4xl" /></TableCell>
                      <TableCell><AdminDataSkeleton className="h-5 w-24" /></TableCell>
                      <TableCell><AdminDataSkeleton className="h-5 w-12" /></TableCell>
                      <TableCell><AdminDataSkeleton className="h-8 w-12" /></TableCell>
                    </TableRow>
                  )) : historyRows.map(r => (
                    <TableRow key={r.eventId}>
                      <TableCell className="tabular-nums">{formatKst(r.decidedAt)}</TableCell>
                      <TableCell><Badge variant={historyResultLabels[r.result].variant}>{historyResultLabels[r.result].label}</Badge></TableCell>
                      <TableCell className="text-xs text-muted-foreground">{actorLabel(r.actorUserId, me)}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{kind === "proposal" ? `${r.itemCount}개` : shortId(r.reviewId)}</TableCell>
                      <TableCell>
                        <Button type="button" size="sm" variant="outline" onClick={() => client && setSelectedHistory({ clientId: client.id, clientName: client.name, kind, row: r })}>
                          보기
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <Table aria-label={listTitle} aria-busy={listLoading}>
                <TableHeader>
                  <TableRow>
                    {["접수 시각 (한국)", "상태", kind === "proposal" ? "원문" : "원문 ID", "상세"].map((x, i) => (
                      <TableHead key={x} scope="col" className={["min-w-40", "min-w-24", "min-w-24", "min-w-16"][i]}>{x}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {listLoading ? Array.from({ length: 2 }, (_, i) => (
                    <TableRow key={`loading-${i}`} aria-hidden="true">
                      <TableCell><AdminDataSkeleton className="h-5 w-36" /></TableCell>
                      <TableCell><AdminDataSkeleton className="h-5 w-16 rounded-4xl" /></TableCell>
                      <TableCell><AdminDataSkeleton className="h-5 w-20" /></TableCell>
                      <TableCell><AdminDataSkeleton className="h-8 w-12" /></TableCell>
                    </TableRow>
                  )) : rows.map(r => (
                    <TableRow key={r.reviewId}>
                      <TableCell className="tabular-nums">{formatKst(r.createdAt)}</TableCell>
                      <TableCell>
                        <Badge variant={r.status === "conflict" ? "destructive" : "secondary"}>{label(reviewStatusLabels, r.status)}</Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {kind === "proposal" ? (r.sourceMessageId ? "있음" : "없음 (수동 제안)") : shortId(r.reviewId)}
                      </TableCell>
                      <TableCell>
                        <Button type="button" size="sm" variant="outline" onClick={() => client && setSelected({ clientId: client.id, clientName: client.name, kind, row: r })}>
                          보기
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {!listLoading && (mode === "history" ? historyCursor : cursor) && (
              <div className="flex justify-center">
                <Button type="button" variant="outline" disabled={busy} onClick={() => void (mode === "history" ? loadHistory(clientId, kind, historyCursor) : loadPage(clientId, kind, cursor))}>
                  {moreLoading && <Spinner aria-hidden="true" />}
                  더 보기
                </Button>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              한 번에 20건씩 {mode === "history" ? "처리 시각" : "접수 시각"} 최신순으로 표시합니다. 목록은 조회할 때마다 바뀔 수 있으며, 전체 건수는 표시하지 않습니다.
            </p>
          </CardContent>
        </Card>
      </div>
      {selected && (
        <AdminReviewSheet
          key={`${selected.clientId}:${selected.kind}:${selected.row.reviewId}`}
          clientId={selected.clientId}
          clientName={selected.clientName}
          kind={selected.kind}
          row={selected.row}
          onClose={() => setSelected(null)}
          onDecided={message => {
            const done = selected;
            setSelected(null);
            setNotice(message);
            // Reload the first page so the handled row leaves the list from the server's view, not a local guess.
            if (done.clientId === clientId && done.kind === kind) void loadPage(clientId, kind, null);
          }}
        />
      )}
      {selectedHistory && (
        <AdminReviewHistorySheet
          key={`${selectedHistory.clientId}:${selectedHistory.kind}:${selectedHistory.row.eventId}`}
          clientId={selectedHistory.clientId}
          clientName={selectedHistory.clientName}
          kind={selectedHistory.kind}
          row={selectedHistory.row}
          me={me}
          onClose={() => setSelectedHistory(null)}
        />
      )}
    </AdminContent>
  );
}
