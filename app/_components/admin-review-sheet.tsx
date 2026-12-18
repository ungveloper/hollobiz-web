"use client";

import { AdminDataSkeleton } from "@/app/_components/admin-data-skeleton";
import {
  comparisonLabels, decisionDoneMessages, decisionRequestBody, detailRequestBody, formatKst, normalizeReviewReason, parseDecision, REVIEW_REASON_MAX, intentLabels, label, localStatusLabels, operationLabels, parseDetail,
  referenceModeLabels, reviewErrorMessage, reviewKindLabels, reviewStatusLabels, roleLabels, snapshotText, targetTypeLabels,
  type ReviewViewDetail, type ReviewViewItem, type ReviewViewKind, type ReviewViewRow,
} from "@/app/_lib/admin-review-view";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Badge } from "@/app/_shadcn/components/ui/badge";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Separator } from "@/app/_shadcn/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/app/_shadcn/components/ui/sheet";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { Textarea } from "@/app/_shadcn/components/ui/textarea";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

// Stored text and JSON are untrusted: rendered as React text only, never as HTML or markdown.
function Snapshot({ title, value }: { title: string; value: unknown }) {
  return (
    <div className="grid min-w-0 gap-1">
      <span className="text-xs text-muted-foreground">{title}</span>
      <pre className="max-h-72 overflow-auto rounded-md border bg-muted/40 p-2 text-xs leading-relaxed whitespace-pre-wrap break-all">{snapshotText(value)}</pre>
    </div>
  );
}
function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="break-all">{children}</dd>
    </div>
  );
}
function Item({ item, index }: { item: ReviewViewItem; index: number }) {
  return (
    <section className="grid min-w-0 gap-3 rounded-lg border p-3" aria-label={`제안 항목 ${index + 1}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">항목 {index + 1}</span>
        <Badge variant="secondary">{label(targetTypeLabels, item.targetType)}</Badge>
        <Badge variant="outline">{label(operationLabels, item.operation)}</Badge>
        <Badge variant={item.status === "conflict" ? "destructive" : "outline"}>{label(reviewStatusLabels, item.status)}</Badge>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <Field name="대상 ID">{item.targetId ?? "신규 (아직 없음)"}</Field>
        <Field name="기준 revision">{item.baseRevisionNo ?? "—"}</Field>
        <Field name="제안 공개 등급">{label(roleLabels, item.proposedMinimumRole)}</Field>
        <Field name="승인 필요 등급">{label(roleLabels, item.requiredApprovalRole)}</Field>
      </dl>
      <Snapshot title="제안 당시 기존 내용" value={item.beforeSnapshot} />
      <Snapshot title="제안 내용" value={item.proposedSnapshot} />
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">현재 승인 지식과 비교</span>
          <span className="text-xs text-muted-foreground">{label(referenceModeLabels, item.referenceMode)}</span>
        </div>
        {item.targets.length === 0 ? (
          <p className="text-xs text-muted-foreground">저장된 비교 대상이 없습니다. 비교 대상이 없다고 해서 신규이거나 중복이 없다는 뜻은 아닙니다.</p>
        ) : item.targets.map(t => {
          const c = comparisonLabels[t.comparisonStatus];
          return (
            <div key={t.targetId} className="grid min-w-0 gap-2 rounded-md bg-muted/30 p-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant={c?.variant ?? "outline"}>{c?.label ?? t.comparisonStatus}</Badge>
                <span className="break-all text-muted-foreground">{label(targetTypeLabels, t.targetType)} {t.targetId}</span>
              </div>
              <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <Field name="기준 revision">{t.baseRevisionNo}</Field>
                <Field name="현재 revision">{t.currentRevisionNo ?? "—"}</Field>
                <Field name="현재 상태">{label(localStatusLabels, t.localStatus, "없음")}</Field>
                <Field name="직접 공개 등급">{label(roleLabels, t.directMinimumRole)}</Field>
              </dl>
              {t.lastApprovedSnapshot !== null && <Snapshot title="현재 포인터의 마지막 승인 내용" value={t.lastApprovedSnapshot} />}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function DetailSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden="true">
      <div className="grid gap-1"><AdminDataSkeleton className="h-4 w-16" /><AdminDataSkeleton className="h-20 w-full" /></div>
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="grid gap-3 rounded-lg border p-3">
          <div className="flex gap-2"><AdminDataSkeleton className="h-5 w-12" /><AdminDataSkeleton className="h-5 w-16 rounded-4xl" /><AdminDataSkeleton className="h-5 w-12 rounded-4xl" /></div>
          <div className="grid grid-cols-2 gap-3">{Array.from({ length: 4 }, (_, j) => <div key={j} className="grid gap-1"><AdminDataSkeleton className="h-3 w-16" /><AdminDataSkeleton className="h-4 w-24" /></div>)}</div>
          <AdminDataSkeleton className="h-24 w-full" />
        </div>
      ))}
    </div>
  );
}

export default function AdminReviewSheet({ clientId, clientName, kind, row, onClose, onDecided }: {
  clientId: string;
  clientName: string;
  kind: ReviewViewKind;
  row: ReviewViewRow;
  onClose: () => void;
  onDecided: (message: string) => void;
}) {
  const [detail, setDetail] = useState<ReviewViewDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  // One decision attempt keeps one requestId until it succeeds or is cancelled (idempotent retry).
  const [confirm, setConfirm] = useState<{ requestId: string } | null>(null);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [decisionError, setDecisionError] = useState("");
  const actionLabel = kind === "proposal" ? "반려" : "처리 완료";

  const submit = useCallback(async () => {
    if (!confirm || submitting) return;
    const normalized = normalizeReviewReason(kind === "proposal" ? reason : "");
    if (!normalized.ok) { setDecisionError(normalized.message); return; }
    setSubmitting(true); setDecisionError("");
    try {
      const response = await fetch("/api/admin/review-decision", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(decisionRequestBody(clientId, kind, row, confirm.requestId, normalized.reason)),
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) { setDecisionError(reviewErrorMessage((result as { code?: unknown } | null)?.code, "처리하지 못했습니다. 다시 시도해 주세요.")); return; }
      const outcome = parseDecision(result, clientId, kind, row);
      if (!outcome) { setDecisionError("처리 결과를 확인할 수 없습니다. 같은 버튼으로 다시 시도해 주세요."); return; }
      onDecided(decisionDoneMessages[outcome]);
    } catch {
      setDecisionError("처리 결과를 확인하지 못했습니다. 같은 버튼으로 다시 시도하면 중복 없이 처리됩니다.");
    } finally {
      setSubmitting(false);
    }
  }, [clientId, confirm, kind, onDecided, reason, row, submitting]);

  const load = useCallback(async () => {
    controller.current?.abort();
    const ac = new AbortController();
    controller.current = ac;
    setLoading(true); setError(""); setDetail(null);
    try {
      const response = await fetch("/api/admin/review-detail", {
        method: "POST", cache: "no-store", credentials: "same-origin", signal: ac.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(detailRequestBody(clientId, kind, row)),
      });
      const result: unknown = await response.json().catch(() => null);
      if (ac.signal.aborted) return;
      if (!response.ok) { setError(reviewErrorMessage((result as { code?: unknown } | null)?.code, "검토 상세를 불러오지 못했습니다.")); return; }
      const parsed = parseDetail(result, clientId, row, kind);
      if (!parsed) { setError("검토 상세 응답을 확인할 수 없습니다. 다시 시도해 주세요."); return; }
      setDetail(parsed);
    } catch {
      if (!ac.signal.aborted) setError("검토 상세를 불러오지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (controller.current === ac) setLoading(false);
    }
  }, [clientId, kind, row]);

  useEffect(() => {
    // Defer so the request starts after the sheet mounts; abort when it closes.
    const timer = setTimeout(() => void load(), 0);
    return () => { clearTimeout(timer); controller.current?.abort(); };
  }, [load]);

  return (
    <Sheet open onOpenChange={open => { if (!open && !submitting) onClose(); }}>
      <SheetContent side="right" className="data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-xl">
        <SheetHeader className="shrink-0 pr-12">
          <SheetTitle className="break-words">{reviewKindLabels[kind]} 상세</SheetTitle>
          <SheetDescription className="break-all">{clientName} · {formatKst(row.createdAt)} (한국 시간)</SheetDescription>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge variant={row.status === "conflict" ? "destructive" : "secondary"}>{label(reviewStatusLabels, row.status)}</Badge>
            {row.requestVersion !== null && <Badge variant="outline">버전 {row.requestVersion}</Badge>}
          </div>
        </SheetHeader>
        <div className="grid min-h-0 flex-1 auto-rows-min gap-5 overflow-y-auto overscroll-contain px-4 pb-4">
          <Alert>
            <AlertDescription>
              표시된 내용은 조회한 시점의 정보입니다. 현재 공개 등급은 대상에 직접 지정된 값만 보여 주며 상위 카테고리 권한은 반영하지 않습니다. 이 화면에서는 {kind === "proposal" ? "반려만 할 수 있고 승인과 수정은 아직 지원하지 않습니다" : "처리 완료 기록만 할 수 있습니다"}.
            </AlertDescription>
          </Alert>
          <span role="status" className="sr-only">{loading ? "검토 상세를 불러오는 중입니다." : ""}</span>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div aria-busy={loading} className="grid min-w-0 gap-5">
            {loading ? <DetailSkeleton /> : detail && (
              <>
                <section className="grid min-w-0 gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-medium">원문</h3>
                    {detail.source && <Badge variant="outline">{label(intentLabels, detail.source.intent)}</Badge>}
                  </div>
                  {detail.source ? (
                    <p className="max-h-80 overflow-auto rounded-md border bg-muted/40 p-3 text-sm whitespace-pre-wrap break-words">{detail.source.content}</p>
                  ) : (
                    <p className="text-sm text-muted-foreground">연결된 원문이 없는 제안입니다.</p>
                  )}
                </section>
                <Separator />
                {detail.kind === "overflow" ? (
                  <p className="text-sm text-muted-foreground">
                    비교 한도를 넘어 자동 분류하지 않은 원문입니다. 학습 제안이 아니며, 현재 승인 지식과의 비교 대상도 아닙니다.
                  </p>
                ) : (
                  <section className="grid min-w-0 gap-3">
                    <div className="grid gap-0.5">
                      <h3 className="font-medium">제안 항목 {detail.items.length}개</h3>
                      <p className="text-xs text-muted-foreground">비교는 제안에 저장된 대상만 조회한 결과이며, 전체 지식과의 비교가 아닙니다.</p>
                    </div>
                    {detail.items.map((item, index) => <Item key={item.itemId} item={item} index={index} />)}
                  </section>
                )}
              </>
            )}
          </div>
        </div>
        {confirm && (
          <section className="grid shrink-0 gap-3 border-t bg-muted/30 px-4 py-3" aria-label={`${actionLabel} 확인`}>
            <p className="text-sm">
              {kind === "proposal"
                ? "이 학습 제안 전체를 반려합니다. 승인 지식은 바뀌지 않으며, 반려 기록과 처리자가 남습니다. 되돌릴 수 없습니다."
                : "이 원문을 처리 완료로 기록하고 목록에서 숨깁니다. 원문은 삭제하거나 바꾸지 않으며, 처리 기록과 처리자가 남습니다."}
            </p>
            {kind === "proposal" && (
              <div className="grid gap-1">
                <label htmlFor="review-reason" className="text-xs text-muted-foreground">반려 사유 (선택, {REVIEW_REASON_MAX}자 이하)</label>
                <Textarea id="review-reason" value={reason} maxLength={REVIEW_REASON_MAX * 2} disabled={submitting} onChange={e => setReason(e.target.value)} className="max-h-32" />
              </div>
            )}
            {decisionError && (
              <Alert variant="destructive">
                <AlertDescription>{decisionError}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-row justify-end gap-2">
              <Button variant="outline" size="sm" type="button" disabled={submitting} onClick={() => { setConfirm(null); setDecisionError(""); }}>취소</Button>
              <Button variant="destructive" size="sm" type="button" disabled={submitting} onClick={() => void submit()}>
                {submitting && <Spinner aria-hidden="true" />}
                {actionLabel} 확정
              </Button>
            </div>
          </section>
        )}
        <SheetFooter className="shrink-0 flex-row justify-end gap-2">
          {!confirm && (
            <Button variant="destructive" size="sm" type="button" disabled={loading || !detail} className="mr-auto" onClick={() => { setConfirm({ requestId: crypto.randomUUID() }); setDecisionError(""); }}>
              {actionLabel}
            </Button>
          )}
          <Button variant="outline" size="sm" type="button" disabled={loading || submitting} onClick={() => void load()}>
            {loading && <Spinner aria-hidden="true" />}
            다시 조회
          </Button>
          <Button variant="outline" size="sm" type="button" disabled={submitting} onClick={onClose}>닫기</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
