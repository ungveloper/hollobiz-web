"use client";

import { AdminDataSkeleton } from "@/app/_components/admin-data-skeleton";
import {
  approvalDoneMessage, approvalFailureMessage, approvalPreview, approvalRequestBody, approvalRoleHelp, approvalRoles, approvalBlockMessages, parseApproval,
  type ApprovalPreview, type ApprovalRole,
  comparisonLabels, decisionDoneMessages, decisionRequestBody, detailRequestBody, formatKst, normalizeReviewReason, parseDecision, REVIEW_REASON_MAX, intentLabels, label, localStatusLabels, operationLabels, parseDetail,
  referenceModeLabels, reviewErrorMessage, reviewKindLabels, reviewStatusLabels, roleLabels, shortId, snapshotText, targetTypeLabels,
  type ReviewViewDetail, type ReviewViewItem, type ReviewViewKind, type ReviewViewRow,
} from "@/app/_lib/admin-review-view";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Badge } from "@/app/_shadcn/components/ui/badge";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Separator } from "@/app/_shadcn/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/app/_shadcn/components/ui/sheet";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { Textarea } from "@/app/_shadcn/components/ui/textarea";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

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

function ApprovalPanel({ previews, roles, locked, onRole }: {
  previews: ApprovalPreview[];
  roles: Record<string, ApprovalRole>;
  locked: boolean;
  onRole: (itemId: string, role: ApprovalRole) => void;
}) {
  return (
    <ol className="grid max-h-[45vh] gap-2 overflow-y-auto overscroll-contain pr-1">
      {previews.map((p, index) => (
        <li key={p.itemId} className="grid min-w-0 gap-2 rounded-md border bg-background p-2.5 text-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">항목 {index + 1}</span>
            {p.action && <Badge variant="secondary">{p.action === "create" ? "신규 지식 등록" : "기존 지식 수정"}</Badge>}
            {p.category?.kind === "new" && <Badge variant="outline">새 카테고리: {p.category.name}</Badge>}
            {p.category?.kind === "existing" && <Badge variant="outline">기존 카테고리 {shortId(p.category.id)}</Badge>}
            {p.targetId && <Badge variant="outline">대상 {shortId(p.targetId)}</Badge>}
          </div>
          {p.content !== null && <p className="max-h-24 overflow-auto rounded bg-muted/40 p-2 text-xs whitespace-pre-wrap break-words">{p.content}</p>}
          {p.block ? (
            <p className="text-xs text-destructive">{approvalBlockMessages[p.block]}</p>
          ) : (
            <div className="grid gap-1">
              <label htmlFor={`approval-role-${p.itemId}`} className="text-xs text-muted-foreground">공개 범위 (AI 제안: {label(roleLabels, p.suggestedRole)})</label>
              <select
                id={`approval-role-${p.itemId}`}
                value={roles[p.itemId] ?? p.suggestedRole}
                disabled={locked}
                onChange={e => onRole(p.itemId, e.target.value as ApprovalRole)}
                className="h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              >
                {approvalRoles.map(r => <option key={r} value={r}>{label(roleLabels, r)}</option>)}
              </select>
              <span className="text-xs text-muted-foreground">{approvalRoleHelp[roles[p.itemId] ?? p.suggestedRole]}</span>
            </div>
          )}
        </li>
      ))}
    </ol>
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
  const [confirm, setConfirm] = useState<{ mode: "decide" | "approve"; requestId: string } | null>(null);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [decisionError, setDecisionError] = useState("");
  // STEP 06D-2: confirmed minimum role per item. Locked once an attempt's outcome is unknown, so a retry
  // with the same requestId never carries different choices.
  const [roles, setRoles] = useState<Record<string, ApprovalRole>>({});
  const [locked, setLocked] = useState(false);
  const actionLabel = kind === "proposal" ? "반려" : "처리 완료";
  const previews = useMemo(() => detail?.kind === "proposal" ? detail.items.map(approvalPreview) : [], [detail]);
  const blocked = previews.length === 0 || previews.some(p => p.block !== null);

  const approve = useCallback(async () => {
    if (!confirm || confirm.mode !== "approve" || submitting || blocked) return;
    setSubmitting(true); setDecisionError("");
    let uncertain = false;
    try {
      const response = await fetch("/api/admin/review-approval", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(approvalRequestBody(clientId, row, confirm.requestId, previews.map(p => ({ itemId: p.itemId, minimumRole: roles[p.itemId] ?? p.suggestedRole })))),
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const code = (result as { code?: unknown } | null)?.code;
        uncertain = code === "REVIEW_APPROVAL_UNAVAILABLE" || code === "REQUEST_ABORTED" || result === null;
        setDecisionError(approvalFailureMessage(result, previews) ?? reviewErrorMessage(code, "승인하지 못했습니다. 다시 시도해 주세요."));
        return;
      }
      const outcome = parseApproval(result, clientId, row);
      if (!outcome) { uncertain = true; setDecisionError("승인 결과를 확인할 수 없습니다. 같은 버튼으로 다시 시도해 주세요."); return; }
      onDecided(approvalDoneMessage(outcome));
    } catch {
      uncertain = true;
      setDecisionError("승인 결과를 확인하지 못했습니다. 같은 버튼으로 다시 시도하면 중복 없이 처리됩니다.");
    } finally {
      if (uncertain) setLocked(true);
      setSubmitting(false);
    }
  }, [blocked, clientId, confirm, onDecided, previews, roles, row, submitting]);

  const submit = useCallback(async () => {
    if (!confirm || confirm.mode !== "decide" || submitting) return;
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
              표시된 내용은 조회한 시점의 정보입니다. 현재 공개 등급은 대상에 직접 지정된 값만 보여 주며 상위 카테고리 권한은 반영하지 않습니다. 이 화면에서는 {kind === "proposal" ? "제안 전체를 승인하거나 반려할 수 있고, 승인 전 내용 수정은 아직 지원하지 않습니다" : "처리 완료 기록만 할 수 있습니다"}. 승인할 때 서버가 최신 지식과 다시 대조합니다.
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
        {confirm?.mode === "approve" && (
          <section className="grid shrink-0 gap-3 border-t bg-muted/30 px-4 py-3" aria-label="승인 확인">
            <p className="text-sm">
              이 학습 제안 전체를 승인해 아래 내용을 승인 지식으로 등록합니다. 항목마다 공개 범위를 확인해 주세요. 승인자와 시각이 기록되며 되돌릴 수 없습니다.
            </p>
            <ApprovalPanel previews={previews} roles={roles} locked={locked || submitting} onRole={(itemId, role) => setRoles(r => ({ ...r, [itemId]: role }))} />
            {blocked && <p className="text-xs text-muted-foreground">승인할 수 없는 항목이 있어 제안 전체를 승인할 수 없습니다. 반려해 주세요.</p>}
            {decisionError && (
              <Alert variant="destructive">
                <AlertDescription>{decisionError}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-row justify-end gap-2">
              <Button variant="outline" size="sm" type="button" disabled={submitting} onClick={() => { setConfirm(null); setDecisionError(""); setLocked(false); }}>취소</Button>
              <Button size="sm" type="button" disabled={submitting || blocked} onClick={() => void approve()}>
                {submitting && <Spinner aria-hidden="true" />}
                승인 확정
              </Button>
            </div>
          </section>
        )}
        {confirm?.mode === "decide" && (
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
            <div className="mr-auto flex gap-2">
              {kind === "proposal" && (
                <Button size="sm" type="button" disabled={loading || !detail} onClick={() => { setConfirm({ mode: "approve", requestId: crypto.randomUUID() }); setRoles({}); setLocked(false); setDecisionError(""); }}>
                  승인
                </Button>
              )}
              <Button variant="destructive" size="sm" type="button" disabled={loading || !detail} onClick={() => { setConfirm({ mode: "decide", requestId: crypto.randomUUID() }); setDecisionError(""); }}>
                {actionLabel}
              </Button>
            </div>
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
