"use client";

import AdminContent from "@/app/_components/admin-content";
import { AdminDataSkeleton } from "@/app/_components/admin-data-skeleton";
import AdminReviewSheet from "@/app/_components/admin-review-sheet";
import {
  appendPage, formatKst, label, parseQueuePage, queueRequestBody, reviewClients, reviewErrorMessage, reviewKindLabels,
  reviewStatusLabels, shortId, type ReviewViewClient, type ReviewViewCursor, type ReviewViewKind, type ReviewViewRow,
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

async function post(url: string, body: unknown, signal?: AbortSignal) {
  const response = await fetch(url, {
    method: "POST", cache: "no-store", credentials: "same-origin", signal,
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result: unknown = await response.json().catch(() => null);
  return { response, result };
}

// STEP 06C list + STEP 06D-1 reject/handled actions in the detail sheet. Approve and edit come later.
export default function AdminReviewBrowser() {
  const [clients, setClients] = useState<ReviewViewClient[]>([]);
  const [clientsLoading, setClientsLoading] = useState(true);
  const [clientId, setClientId] = useState("");
  const [kind, setKind] = useState<ReviewViewKind>("proposal");
  const [rows, setRows] = useState<ReviewViewRow[]>([]);
  const [cursor, setCursor] = useState<ReviewViewCursor | null>(null);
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

  useEffect(() => {
    const timer = setTimeout(() => void loadClients(), 0);
    return () => clearTimeout(timer);
  }, [loadClients]);
  useEffect(() => {
    if (!clientId) return;
    const timer = setTimeout(() => void loadPage(clientId, kind, null), 0);
    return () => { clearTimeout(timer); listRequest.current?.abort(); };
  }, [clientId, kind, loadPage]);

  const busy = clientsLoading || listLoading || moreLoading;
  const client = clients.find(c => c.id === clientId);
  async function refresh() {
    await loadClients();
    if (clientId) await loadPage(clientId, kind, null);
  }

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
          AI가 대화에서 만든 학습 제안과, 비교 한도를 넘어 자동 분류하지 않은 원문을 조회합니다. 상세 화면에서 제안 승인·반려와 원문 처리 완료를 할 수 있으며, 승인 전 내용 수정은 아직 지원하지 않습니다.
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
          <CardContent className="grid gap-4 sm:grid-cols-2">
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
          <CardHeader><CardTitle>{reviewKindLabels[kind]} 목록</CardTitle></CardHeader>
          <CardContent className="grid gap-4">
            <span role="status" className="sr-only">{listLoading ? "검토 목록을 불러오는 중입니다." : ""}</span>
            {!clientId && !clientsLoading ? (
              <p className="text-sm text-muted-foreground">고객사를 선택해 주세요.</p>
            ) : !listLoading && loaded && rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">검토할 항목이 없습니다.</p>
            ) : !listLoading && !loaded ? (
              <p className="text-sm text-muted-foreground">목록을 불러오지 못했습니다.</p>
            ) : (
              <Table aria-label={`${reviewKindLabels[kind]} 목록`} aria-busy={listLoading}>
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
            {!listLoading && cursor && (
              <div className="flex justify-center">
                <Button type="button" variant="outline" disabled={busy} onClick={() => void loadPage(clientId, kind, cursor)}>
                  {moreLoading && <Spinner aria-hidden="true" />}
                  더 보기
                </Button>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              한 번에 20건씩 최신순으로 표시합니다. 목록은 조회할 때마다 바뀔 수 있으며, 전체 건수는 표시하지 않습니다.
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
    </AdminContent>
  );
}
