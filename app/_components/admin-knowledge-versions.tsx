"use client";

import { AdminDataSkeleton } from "@/app/_components/admin-data-skeleton";
import {
  actorLabel, formatKst, knowledgeRestoreRequestBody, knowledgeRevisionsRequestBody, label, parseKnowledgeRestore, parseKnowledgeVersions,
  restoreFailureMessage, reviewErrorMessage, roleLabels, type KnowledgeVersion, type KnowledgeVersions,
} from "@/app/_lib/admin-review-view";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Badge } from "@/app/_shadcn/components/ui/badge";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { useCallback, useEffect, useRef, useState } from "react";

// STEP 06E-2: every revision of one approved entry and restore of an earlier one. A restore never edits or deletes a
// revision: the chosen one is copied as the newest revision. Stored text is untrusted and rendered as React text only.
function Version({ v, current, me, disabled, onRestore }: { v: KnowledgeVersion; current: KnowledgeVersion | undefined; me: string | null; disabled: boolean; onRestore: (v: KnowledgeVersion) => void }) {
  const isCurrent = v.revisionNo === current?.revisionNo;
  // Identical to the current revision: nothing to restore (the server refuses it too).
  const same = !!current && !isCurrent && v.title === current.title && v.content === current.content && v.minimumRole === current.minimumRole;
  return (
    <li className={`grid min-w-0 gap-2 rounded-lg border p-3 ${isCurrent ? "border-primary/40" : ""}`} aria-label={`${v.revisionNo}번째 버전`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium">{v.revisionNo}번째 버전</span>
        {isCurrent && <Badge variant="secondary">현재 적용 중</Badge>}
        <Badge variant="outline">{label(roleLabels, v.minimumRole)}</Badge>
        {v.restoredFrom && <Badge variant="outline">{v.restoredFrom.revisionNo}번째 버전에서 복원</Badge>}
      </div>
      <p className="text-xs text-muted-foreground break-words">제목: {v.title}</p>
      <p className={`max-h-48 overflow-auto rounded-md border p-2.5 text-sm whitespace-pre-wrap break-words ${isCurrent ? "bg-background" : "bg-muted/40 text-muted-foreground"}`}>{v.content}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground tabular-nums">{formatKst(v.approvedAt)} · {actorLabel(v.approvedBy, me)}</p>
        {same && <span className="text-xs text-muted-foreground">현재 버전과 같은 내용</span>}
        {current && v.revisionNo < current.revisionNo && !same && (
          <Button variant="outline" size="sm" type="button" disabled={disabled} onClick={() => onRestore(v)}>이 버전으로 복원</Button>
        )}
      </div>
    </li>
  );
}

export default function AdminKnowledgeVersions({ clientId, entryId, me, onBack }: { clientId: string; entryId: string; me: string | null; onBack: () => void }) {
  const [data, setData] = useState<KnowledgeVersions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // One restore attempt keeps one requestId until it succeeds or is cancelled (idempotent retry).
  const [confirm, setConfirm] = useState<{ version: KnowledgeVersion; expected: number; requestId: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    controller.current?.abort();
    const ac = new AbortController();
    controller.current = ac;
    setLoading(true); setError(""); setData(null);
    try {
      const response = await fetch("/api/admin/knowledge-revisions", {
        method: "POST", cache: "no-store", credentials: "same-origin", signal: ac.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(knowledgeRevisionsRequestBody(clientId, entryId)),
      });
      const result: unknown = await response.json().catch(() => null);
      if (ac.signal.aborted) return;
      if (!response.ok) { setError(reviewErrorMessage((result as { code?: unknown } | null)?.code, "버전 기록을 불러오지 못했습니다.")); return; }
      const parsed = parseKnowledgeVersions(result, clientId, entryId);
      if (!parsed) { setError("버전 기록 응답을 확인할 수 없습니다. 다시 시도해 주세요."); return; }
      setData(parsed);
    } catch {
      if (!ac.signal.aborted) setError("버전 기록을 불러오지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (controller.current === ac) setLoading(false);
    }
  }, [clientId, entryId]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => { clearTimeout(timer); controller.current?.abort(); };
  }, [load]);

  const restore = useCallback(async () => {
    if (!confirm || submitting) return;
    setSubmitting(true); setRestoreError("");
    try {
      const response = await fetch("/api/admin/knowledge-restore", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(knowledgeRestoreRequestBody(clientId, entryId, confirm.expected, confirm.version.revisionNo, confirm.requestId)),
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setRestoreError(restoreFailureMessage(result) ?? reviewErrorMessage((result as { code?: unknown } | null)?.code, "복원하지 못했습니다. 다시 시도해 주세요."));
        return;
      }
      const outcome = parseKnowledgeRestore(result, clientId, entryId, confirm.expected);
      if (!outcome) { setRestoreError("복원 결과를 확인할 수 없습니다. 같은 버튼으로 다시 시도해 주세요."); return; }
      setConfirm(null);
      setNotice(`${confirm.version.revisionNo}번째 버전 내용을 ${outcome.revisionNo}번째 버전으로 복원했습니다. 이후 AI 답변에는 이 내용이 쓰입니다.`);
      void load();
    } catch {
      setRestoreError("복원 결과를 확인하지 못했습니다. 같은 버튼으로 다시 시도하면 중복 없이 처리됩니다.");
    } finally {
      setSubmitting(false);
    }
  }, [clientId, confirm, entryId, load, submitting]);

  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-0.5">
          <h3 className="font-medium">버전 기록</h3>
          <p className="text-xs text-muted-foreground">{data?.categoryName ? `카테고리: ${data.categoryName} · ` : ""}최신 버전부터 표시합니다.</p>
        </div>
        <Button variant="outline" size="sm" type="button" disabled={submitting} onClick={onBack}>처리 기록으로</Button>
      </div>
      <Alert>
        <AlertDescription>
          복원하면 선택한 버전의 내용이 새 버전으로 추가되어 현재 내용이 됩니다. 기존 버전은 지우거나 바꾸지 않으며, 복원한 사람과 시각이 기록됩니다.
        </AlertDescription>
      </Alert>
      <span role="status" className="sr-only">{loading ? "버전 기록을 불러오는 중입니다." : notice}</span>
      {notice && !loading && (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {confirm && (
        <section className="grid gap-3 rounded-lg border bg-muted/30 p-3" aria-label="복원 확인">
          <p className="text-sm">
            {confirm.version.revisionNo}번째 버전 내용을 {confirm.expected + 1}번째 버전으로 추가해 현재 내용으로 바꿉니다. 이 내용과 비교했던 처리 대기 제안은 다시 확인이 필요할 수 있습니다.
          </p>
          <p className="text-xs text-muted-foreground">공개 범위도 이 버전 기준인 ‘{label(roleLabels, confirm.version.minimumRole)}’(으)로 바뀝니다.</p>
          <p className="max-h-32 overflow-auto rounded-md border bg-background p-2.5 text-sm whitespace-pre-wrap break-words">{confirm.version.content}</p>
          {restoreError && (
            <Alert variant="destructive">
              <AlertDescription>{restoreError}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-row justify-end gap-2">
            <Button variant="outline" size="sm" type="button" disabled={submitting} onClick={() => { setConfirm(null); setRestoreError(""); }}>취소</Button>
            <Button size="sm" type="button" disabled={submitting} onClick={() => void restore()}>
              {submitting && <Spinner aria-hidden="true" />}
              복원 확정
            </Button>
          </div>
        </section>
      )}
      <div aria-busy={loading} className="grid min-w-0 gap-3">
        {loading ? (
          <div className="grid gap-3" aria-hidden="true">
            <AdminDataSkeleton className="h-28 w-full" />
            <AdminDataSkeleton className="h-28 w-full" />
          </div>
        ) : data && (
          <>
            {data.status !== "active" && <p className="text-sm text-muted-foreground">보관된 지식이라 복원할 수 없습니다. 기록만 볼 수 있습니다.</p>}
            <ol className="grid min-w-0 gap-3">
              {data.revisions.map(v => (
                <Version key={v.revisionNo} v={v} current={data.revisions.find(r => r.revisionNo === data.currentRevisionNo)} me={me} disabled={data.status !== "active" || submitting || confirm !== null}
                  onRestore={version => { setNotice(""); setRestoreError(""); setConfirm({ version, expected: data.currentRevisionNo, requestId: crypto.randomUUID() }); }} />
              ))}
            </ol>
          </>
        )}
      </div>
    </div>
  );
}
