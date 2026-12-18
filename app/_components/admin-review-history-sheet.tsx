"use client";

import { AdminDataSkeleton } from "@/app/_components/admin-data-skeleton";
import AdminKnowledgeVersions from "@/app/_components/admin-knowledge-versions";
import {
  actorLabel, formatKst, historyCurrentLabel, historyDetailRequestBody, historyResultLabels, intentLabels, label, operationLabels, parseHistoryDetail,
  proposedFact, reviewErrorMessage, reviewKindLabels, roleLabels, snapshotText, targetTypeLabels,
  type ReviewHistoryDetail, type ReviewHistoryItem, type ReviewHistoryRevision, type ReviewHistoryRow, type ReviewViewKind,
} from "@/app/_lib/admin-review-view";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Badge } from "@/app/_shadcn/components/ui/badge";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Separator } from "@/app/_shadcn/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/app/_shadcn/components/ui/sheet";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

// STEP 06E-1: read-only history detail (06E-2 adds the version list and restore of one approved entry). Stored text is untrusted and rendered as React text only.
function TextBlock({ children, muted }: { children: ReactNode; muted?: boolean }) {
  return <p className={`max-h-60 overflow-auto rounded-md border p-2.5 text-sm whitespace-pre-wrap break-words ${muted ? "bg-muted/40 text-muted-foreground" : "bg-background"}`}>{children}</p>;
}
function Revision({ title, value }: { title: string; value: ReviewHistoryRevision }) {
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>{title}</span>
        <Badge variant="outline">{value.revisionNo}번째 버전</Badge>
        <Badge variant="outline">{label(roleLabels, value.minimumRole)}</Badge>
      </div>
      <p className="text-xs text-muted-foreground break-words">제목: {value.title}</p>
      <TextBlock muted={title !== "승인된 내용"}>{value.content}</TextBlock>
    </div>
  );
}
function Item({ item, index, onVersions }: { item: ReviewHistoryItem; index: number; onVersions: (entryId: string) => void }) {
  const fact = proposedFact(item.proposedSnapshot);
  const r = item.result;
  return (
    <section className="grid min-w-0 gap-3 rounded-lg border p-3" aria-label={`항목 ${index + 1}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">항목 {index + 1}</span>
        <Badge variant="secondary">{label(targetTypeLabels, item.targetType)}</Badge>
        {r?.state === "resolved" && <Badge variant="outline">{r.revisionNo > 1 ? "기존 지식 수정" : "신규 지식"}</Badge>}
        {!fact && <Badge variant="outline">{label(operationLabels, item.operation)}</Badge>}
      </div>
      <div className="grid min-w-0 gap-1">
        <span className="text-xs text-muted-foreground">AI 제안 원문{fact?.category ? ` · 새 카테고리 제안: ${fact.category}` : ""}</span>
        {fact ? <TextBlock muted>{fact.content}</TextBlock> : <pre className="max-h-60 overflow-auto rounded-md border bg-muted/40 p-2 text-xs whitespace-pre-wrap break-all">{snapshotText(item.proposedSnapshot)}</pre>}
      </div>
      {r?.state === "resolved" && (
        <div className="grid min-w-0 gap-3">
          {r.before && <Revision title="이전 내용" value={r.before} />}
          <Revision title="승인된 내용" value={r} />
          {fact && fact.content.trim() !== r.content.trim() && <p className="text-xs text-muted-foreground">승인자가 AI 제안과 다른 내용으로 수정해 승인했습니다.</p>}
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>현재 상태</span>
            <Badge variant={historyCurrentLabel(r).variant}>{historyCurrentLabel(r).label}</Badge>
            <Button variant="outline" size="sm" type="button" className="ml-auto" onClick={() => onVersions(r.entryId)}>버전 기록</Button>
          </div>
        </div>
      )}
      {r && r.state !== "resolved" && (
        <p className="text-xs text-muted-foreground">
          {r.revisionNo}번째 버전으로 승인되었으나, {r.state === "missing" ? "반영된 지식을 찾지 못했습니다" : "반영된 지식을 하나로 특정할 수 없습니다"}. 승인 기록 자체는 유효합니다.
        </p>
      )}
    </section>
  );
}
function DetailSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden="true">
      <AdminDataSkeleton className="h-5 w-24" />
      <AdminDataSkeleton className="h-20 w-full" />
      <AdminDataSkeleton className="h-5 w-32" />
      <AdminDataSkeleton className="h-40 w-full" />
    </div>
  );
}

export default function AdminReviewHistorySheet({ clientId, clientName, kind, row, me, onClose }: {
  clientId: string; clientName: string; kind: ReviewViewKind; row: ReviewHistoryRow; me: string | null; onClose: () => void;
}) {
  const [detail, setDetail] = useState<ReviewHistoryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // STEP 06E-2: version list of one approved entry, shown in place of the record; returning reloads the record.
  const [versions, setVersions] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    controller.current?.abort();
    const ac = new AbortController();
    controller.current = ac;
    setLoading(true); setError(""); setDetail(null);
    try {
      const response = await fetch("/api/admin/review-history-detail", {
        method: "POST", cache: "no-store", credentials: "same-origin", signal: ac.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(historyDetailRequestBody(clientId, kind, row)),
      });
      const result: unknown = await response.json().catch(() => null);
      if (ac.signal.aborted) return;
      if (!response.ok) { setError(reviewErrorMessage((result as { code?: unknown } | null)?.code, "처리 기록을 불러오지 못했습니다.")); return; }
      const parsed = parseHistoryDetail(result, clientId, kind, row);
      if (!parsed) { setError("처리 기록 응답을 확인할 수 없습니다. 다시 시도해 주세요."); return; }
      setDetail(parsed);
    } catch {
      if (!ac.signal.aborted) setError("처리 기록을 불러오지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (controller.current === ac) setLoading(false);
    }
  }, [clientId, kind, row]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => { clearTimeout(timer); controller.current?.abort(); };
  }, [load]);
  const result = historyResultLabels[row.result];

  return (
    <Sheet open onOpenChange={open => { if (!open) onClose(); }}>
      <SheetContent side="right" className="data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-xl">
        <SheetHeader className="shrink-0 pr-12">
          <SheetTitle className="break-words">{reviewKindLabels[kind]} 처리 기록</SheetTitle>
          <SheetDescription className="break-all">{clientName} · 처리 {formatKst(row.decidedAt)} (한국 시간)</SheetDescription>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge variant={result.variant}>{result.label}</Badge>
            <Badge variant="outline">처리자: {actorLabel(row.actorUserId, me)}</Badge>
          </div>
        </SheetHeader>
        <div className="grid min-h-0 flex-1 auto-rows-min gap-5 overflow-y-auto overscroll-contain px-4 pb-4">
          {versions ? <AdminKnowledgeVersions clientId={clientId} entryId={versions} me={me} onBack={() => { setVersions(null); void load(); }} /> : (<>
          <Alert>
            <AlertDescription>
              이미 처리된 기록이며 처리 결과는 바꿀 수 없습니다. ‘현재 상태’는 조회한 시점의 정보이며, 승인된 지식은 ‘버전 기록’에서 이전 버전으로 복원할 수 있습니다.
            </AlertDescription>
          </Alert>
          <span role="status" className="sr-only">{loading ? "처리 기록을 불러오는 중입니다." : ""}</span>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div aria-busy={loading} className="grid min-w-0 gap-5">
            {loading ? <DetailSkeleton /> : detail && (
              <>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div className="min-w-0 space-y-1"><dt className="text-xs text-muted-foreground">접수 시각 (한국)</dt><dd className="tabular-nums">{formatKst(detail.createdAt)}</dd></div>
                  <div className="min-w-0 space-y-1"><dt className="text-xs text-muted-foreground">처리 시각 (한국)</dt><dd className="tabular-nums">{formatKst(detail.decidedAt)}</dd></div>
                  {detail.summary && (
                    <>
                      <div className="min-w-0 space-y-1"><dt className="text-xs text-muted-foreground">수정 후 승인한 항목</dt><dd>{detail.summary.edited === null ? "기록 없음" : `${detail.summary.edited}개`}</dd></div>
                      <div className="min-w-0 space-y-1"><dt className="text-xs text-muted-foreground">제안자 본인 승인</dt><dd>{detail.summary.selfApproval === null ? "기록 없음" : detail.summary.selfApproval ? "예" : "아니요"}</dd></div>
                    </>
                  )}
                </dl>
                {detail.result === "rejected" && (
                  <section className="grid min-w-0 gap-1">
                    <h3 className="font-medium">반려 사유</h3>
                    {detail.reason ? <TextBlock>{detail.reason}</TextBlock> : <p className="text-sm text-muted-foreground">입력된 사유가 없습니다.</p>}
                  </section>
                )}
                <section className="grid min-w-0 gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-medium">원문</h3>
                    {detail.source && <Badge variant="outline">{label(intentLabels, detail.source.intent)}</Badge>}
                  </div>
                  {detail.source ? <TextBlock muted>{detail.source.content}</TextBlock> : <p className="text-sm text-muted-foreground">연결된 원문이 없는 제안입니다.</p>}
                </section>
                {detail.kind === "proposal" && (
                  <>
                    <Separator />
                    <section className="grid min-w-0 gap-3">
                      <div className="grid gap-0.5">
                        <h3 className="font-medium">항목 {detail.items.length}개</h3>
                        <p className="text-xs text-muted-foreground">
                          {detail.result === "approved" ? "AI 제안 원문과 실제로 승인 지식에 반영된 내용을 함께 보여 줍니다." : "반려된 제안은 승인 지식에 반영되지 않았습니다."}
                        </p>
                      </div>
                      {detail.items.map((item, index) => <Item key={item.itemId} item={item} index={index} onVersions={setVersions} />)}
                    </section>
                  </>
                )}
              </>
            )}
          </div>
          </>)}
        </div>
        <SheetFooter className="shrink-0 flex-row justify-end gap-2">
          <Button variant="outline" size="sm" type="button" disabled={loading || versions !== null} onClick={() => void load()}>
            {loading && <Spinner aria-hidden="true" />}
            다시 조회
          </Button>
          <Button variant="outline" size="sm" type="button" onClick={onClose}>닫기</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
