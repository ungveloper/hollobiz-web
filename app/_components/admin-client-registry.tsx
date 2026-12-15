"use client";

import { validClientName, validNewClientId, type RegistryAction } from "@/app/_lib/client-registry-validation";
import AdminClientBudgetSheet from "@/app/_components/admin-client-budget-sheet";
import { AdminDataSkeleton } from "@/app/_components/admin-data-skeleton";
import AdminContent from "@/app/_components/admin-content";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Input } from "@/app/_shadcn/components/ui/input";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Badge } from "@/app/_shadcn/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/_shadcn/components/ui/card";
import { Label } from "@/app/_shadcn/components/ui/label";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/_shadcn/components/ui/table";
import { Textarea } from "@/app/_shadcn/components/ui/textarea";
import { useCallback, useEffect, useState, type FormEvent } from "react";

type Client = { id: string; display_name: string; status: string; installations: { component: string; state: string; schema_version: number }[] };
const statusLabels: Record<string, string> = { draft: "등록 준비", provisioning: "설치 진행", active: "활성", suspended: "중지", failed: "오류", archived: "보관" };
const installLabels: Record<string, string> = { pending: "대기", prepared: "준비", applied: "적용", verified: "검증 완료", failed: "오류" };
const installVariants: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  pending: "outline",
  prepared: "secondary",
  applied: "default",
  verified: "default",
  failed: "destructive",
};
const errors: Record<string, string> = { UNAUTHORIZED: "관리자 권한이 필요합니다.", CLIENT_EXISTS: "이미 등록된 고객사 ID입니다.", INVALID_REQUEST: "입력값을 확인해 주세요.", NOT_DRAFT: "설치 SQL 발급이 가능한 상태가 아닙니다." };
async function request(input: RegistryAction) {
  const response = await fetch("/api/admin/clients", { method: "POST", cache: "no-store", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  const result = await response.json();
  if (!response.ok || result.ok !== true) throw new Error(errors[result.code] || "고객사 관리 데이터를 처리하지 못했습니다. 다시 시도해 주세요.");
  return result;
}
export default function AdminClientRegistry() {
  const [selected, setSelected] = useState<Client | null>(null);
  const [clients, setClients] = useState<Client[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [script, setScript] = useState<{ id: string; sql: string } | null>(null);
  const reload = useCallback(async () => {
    setBusy(true); setListLoading(true); setError("");
    try { const result = await request({ action: "list" }); setClients(result.clients); setLoaded(true); }
    catch (e) { setError(e instanceof Error ? e.message : "조회 실패"); }
    finally { setBusy(false); setListLoading(false); }
  }, []);
  useEffect(() => {
    let active = true;
    void request({ action: "list" }).then(result => {
      if (active) { setClients(result.clients); setLoaded(true); }
    }).catch(e => {
      if (active) setError(e instanceof Error ? e.message : "조회 실패");
    }).finally(() => { if (active) { setBusy(false); setListLoading(false); } });
    return () => { active = false; };
  }, []);
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !validNewClientId(id) || !validClientName(name)) return;
    setBusy(true); setError(""); setMessage(""); setScript(null);
    try { const result = await request({ action: "create", clientId: id, displayName: name }); setClients(result.clients); setId(""); setName(""); setMessage("고객사가 등록 준비 상태로 추가됐습니다."); }
    catch (e) { setError(e instanceof Error ? e.message : "등록 실패"); }
    finally { setBusy(false); }
  }
  async function issue(clientId: string) {
    setBusy(true); setScript(null); setError(""); setMessage("");
    try { const result = await request({ action: "install", clientId }); setScript({ id: clientId, sql: result.sql }); }
    catch (e) { setError(e instanceof Error ? e.message : "SQL 발급 실패"); }
    finally { setBusy(false); }
  }
  async function copy() {
    if (!script) return;
    try { await navigator.clipboard.writeText(script.sql); setMessage("설치 SQL을 복사했습니다."); }
    catch { setError("복사하지 못했습니다. 아래 SQL을 직접 선택해 복사해 주세요."); }
  }
  return (
    <AdminContent
      id="admin-clients"
      title="고객사 관리"
      headerAction={
        <Button type="button" variant="outline" disabled={busy} onClick={() => void reload()}>
          {busy && <Spinner aria-hidden="true" />}
          새로고침
        </Button>
      }
    >
      <div className="space-y-6 pb-8">
        <p className="text-sm text-muted-foreground">고객사를 등록하고 설치 SQL을 발급합니다.</p>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {message && (
          <Alert role="status">
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        )}
        <Card>
          <CardHeader><CardTitle>고객사 목록</CardTitle></CardHeader>
          <CardContent>
            <span role="status" className="sr-only">{listLoading ? "고객사 목록을 불러오는 중입니다." : ""}</span>
            {!loaded && !listLoading ? (
              <p className="text-sm text-muted-foreground">목록을 불러오지 못했습니다.</p>
            ) : !listLoading && clients.length === 0 ? (
              <p className="text-sm text-muted-foreground">등록된 고객사가 없습니다.</p>
            ) : (
              <Table aria-label="고객사 목록" aria-busy={listLoading}>
                <TableHeader>
                  <TableRow>
                    {["고객사", "상태", "DB 설치", "관리"].map((x, index) => <TableHead key={x} scope="col" className={["min-w-28", "min-w-24", "min-w-32", "min-w-20"][index]}>{x}</TableHead>)}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {listLoading ? Array.from({ length: loaded ? Math.max(clients.length, 1) : 2 }, (_, index) => (
                    <TableRow key={`loading-${index}`} aria-hidden="true">
                      <TableCell><div className="grid"><AdminDataSkeleton className="h-5 w-20"/><AdminDataSkeleton className="h-4 w-24"/></div></TableCell>
                      <TableCell><AdminDataSkeleton className="h-5 w-16 rounded-4xl"/></TableCell>
                      <TableCell><div className="flex flex-col items-start gap-1">{Array.from({length: clients[index]?.installations.length ?? 2}, (_, i) => <div key={i} className="flex h-5 items-center gap-1.5"><AdminDataSkeleton className="h-4 w-12"/><AdminDataSkeleton className="h-5 w-10 rounded-4xl"/></div>)}</div></TableCell>
                      <TableCell><div className="flex items-center gap-1">{clients[index]?.status === "draft" && validNewClientId(clients[index].id) && <AdminDataSkeleton className="h-9 w-20"/>}<AdminDataSkeleton className="h-9 w-12"/></div></TableCell>
                    </TableRow>
                  )) : clients.map(c => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <div className="font-medium">{c.display_name}</div>
                        <div className="text-xs text-muted-foreground">{c.id}</div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={c.status === "failed" ? "destructive" : c.status === "active" ? "default" : "secondary"}>
                          {statusLabels[c.status] || c.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col items-start gap-1">
                          {c.installations.map(i => (
                            <div key={i.component} className="flex items-center gap-1.5 text-xs">
                              <span>{i.component === "billing" ? "비용" : "학습"} v{i.schema_version}</span>
                              <Badge variant={installVariants[i.state] || "outline"}>{installLabels[i.state] || i.state}</Badge>
                            </div>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell>
                        {c.status === "draft" && validNewClientId(c.id) ? (
                          <Button type="button" variant="outline" disabled={busy} onClick={() => void issue(c.id)}>설치 SQL</Button>
                        ) : null}
                        <Button type="button" variant="outline" disabled={busy} onClick={() => setSelected(c)}>관리</Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>신규 고객사 등록</CardTitle>
            <CardDescription>등록만으로 AI 호출 또는 데이터 접근이 허용되지 않습니다.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={create} className="space-y-4">
              <div className="grid gap-2">
                <Label htmlFor="registry-client-name">고객사명</Label>
                <Input id="registry-client-name" value={name} onChange={e => setName(e.target.value)} maxLength={240} required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="registry-client-id">고객사 ID</Label>
                <Input id="registry-client-id" aria-describedby="registry-client-id-help" value={id} onChange={e => setId(e.target.value)} maxLength={46} pattern="[a-z][a-z0-9_]{0,45}" required autoComplete="off" spellCheck={false} />
                <p id="registry-client-id-help" className="text-xs text-muted-foreground">영문 소문자로 시작 · 소문자, 숫자, 밑줄 · 최대 46자</p>
              </div>
              <Button type="submit" disabled={!loaded || busy || !validNewClientId(id) || !validClientName(name)}>고객사 등록</Button>
            </form>
          </CardContent>
        </Card>
        {script && (
          <Card>
            <CardHeader>
              <CardTitle>{script.id} · 신규 프로젝트 전용 SQL</CardTitle>
              <CardDescription>기존 프로젝트에 실행하지 마세요. 실행해도 고객사가 자동 활성화되지 않습니다.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Button type="button" variant="outline" onClick={() => void copy()}>전체 SQL 복사</Button>
              <Textarea aria-label="설치 SQL" className="min-h-52 font-mono text-xs" value={script.sql} readOnly />
            </CardContent>
          </Card>
        )}
        <p className="text-xs text-muted-foreground">DB 설치 상태는 중앙 등록 기록입니다. 기존 고객사의 실제 연결 검증 및 예산 관리는 관리 버튼에서 이용할 수 있습니다. 중앙 상태 동기화 및 활성화는 아직 제공되지 않습니다.</p>
      </div>
      {selected && <AdminClientBudgetSheet key={selected.id} client={selected} onClose={() => setSelected(null)} />}
    </AdminContent>
  );
}
