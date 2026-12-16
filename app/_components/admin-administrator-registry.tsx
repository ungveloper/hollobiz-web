"use client";

import AdminContent from "@/app/_components/admin-content";
import { AdminDataSkeleton } from "@/app/_components/admin-data-skeleton";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Badge } from "@/app/_shadcn/components/ui/badge";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/_shadcn/components/ui/card";
import { Input } from "@/app/_shadcn/components/ui/input";
import { Label } from "@/app/_shadcn/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/app/_shadcn/components/ui/sheet";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/_shadcn/components/ui/table";
import { canRegisterForClient, parseRegistrationSnapshot, validRegistrationEmail, type AdminRegistration, type ClientAdminRole, type RegistrationAction, type RegistrationSnapshot, type RegistrationStatus } from "@/app/_lib/client-admin-registration";
import { useEffect, useRef, useState, type FormEvent } from "react";

const roleLabels = { owner:"대표 관리자", admin:"일반 관리자" };
const stateLabels = { pending:"등록 허용", inactive:"비활성" };
const errors: Record<string,string> = {
  UNAUTHORIZED:"최고 관리자 인증이 필요합니다.", INVALID_REQUEST:"입력값을 확인해 주세요.",
  REGISTRATION_EXISTS:"이미 등록된 이메일입니다. 기존 등록을 관리해 주세요.", CLIENT_NOT_READY:"이 고객사는 현재 등록 또는 재활성화할 수 없습니다.",
  STALE_REGISTRATION:"다른 변경이 반영되었습니다. 닫고 새로고침해 주세요.", PLATFORM_ADMIN_PROTECTED:"최고 관리자 계정은 고객사 관리자로 중복 등록할 수 없습니다.",
};
async function request(input: RegistrationAction, signal?: AbortSignal): Promise<RegistrationSnapshot> {
  const response = await fetch("/api/admin/administrators", { method:"POST", cache:"no-store", credentials:"same-origin", headers:{"Content-Type":"application/json"}, body:JSON.stringify(input), signal });
  const data = await response.json();
  if (!response.ok || data?.ok !== true) throw Error(errors[data?.code] ?? "관리자 등록 정보를 처리하지 못했습니다. 목록을 새로고침해 주세요.");
  const snapshot = parseRegistrationSnapshot(data);
  if (!snapshot) throw Error("관리자 등록 정보를 확인하지 못했습니다.");
  return snapshot;
}
function RegistrationEditor({ row, snapshot, onClose, onSaved }: { row:AdminRegistration|null; snapshot:RegistrationSnapshot; onClose:()=>void; onSaved:(s:RegistrationSnapshot)=>void }) {
  const [clientId,setClientId]=useState(row?.clientId ?? "");
  const [email,setEmail]=useState(row?.email ?? "");
  const [role,setRole]=useState<ClientAdminRole>(row?.role ?? "admin");
  const [status,setStatus]=useState<RegistrationStatus>(row?.status ?? "pending");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const submitting=useRef(false);
  const client=snapshot.clients.find(c=>c.id===clientId);
  const canonicalEmail=email.trim().toLowerCase();
  const available=!!client&&canRegisterForClient(client.status);
  const valid=!!client&&validRegistrationEmail(canonicalEmail)&&canonicalEmail!==snapshot.rootEmail&&(status==="inactive"||available)&&(!row||row.role!==role||row.status!==status);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (!valid||submitting.current) return;
    submitting.current=true; setBusy(true);setError("");
    try {
      const result=await request(row?{action:"update",id:row.id,role,status,expectedVersion:row.version}:{action:"create",clientId,email:canonicalEmail,role});
      onSaved(result);
    } catch(e) { setError(e instanceof Error?e.message:"저장 실패"); }
    finally { submitting.current=false;setBusy(false); }
  }
  return <Sheet open onOpenChange={open=>{if(!open&&!submitting.current)onClose();}}>
    <SheetContent side="right" showCloseButton={!busy} className="min-h-0">
      <SheetHeader><SheetTitle>{row?"관리자 등록 관리":"고객사 관리자 등록"}</SheetTitle><SheetDescription>활성 고객사에 등록된 Google 계정만 로그인할 수 있습니다.</SheetDescription></SheetHeader>
      <form id="admin-registration-form" onSubmit={save} className="grid min-h-0 flex-1 auto-rows-min gap-5 overflow-y-auto px-4 pb-4">
        {error&&<Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <div className="grid gap-2">
          <Label htmlFor="administrator-client">고객사</Label>
          {row?<p id="administrator-client" className="break-words text-sm">{client?.displayName ?? row.clientId}</p>:
            <select id="administrator-client" value={clientId} onChange={e=>setClientId(e.target.value)} disabled={busy} required className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50">
              <option value="">고객사 선택</option>{snapshot.clients.filter(c=>canRegisterForClient(c.status)).map(c=><option key={c.id} value={c.id}>{c.displayName} ({c.id})</option>)}
            </select>}
        </div>
        <div className="grid gap-2"><Label htmlFor="administrator-email">Google 계정 이메일</Label><Input id="administrator-email" type="email" value={email} onChange={e=>setEmail(e.target.value)} maxLength={254} autoComplete="off" disabled={busy} readOnly={!!row} required />
          <p className="text-xs text-muted-foreground">실제로 로그인할 Google 계정의 이메일을 입력하세요. 초대 메일은 발송되지 않습니다.</p></div>
        <div className="grid gap-2"><Label>예정 권한</Label><div role="group" aria-label="예정 권한" className="flex flex-wrap gap-2">{(["owner","admin"] as const).map(r=><Button key={r} type="button" aria-pressed={role===r} variant={role===r?"default":"outline"} disabled={busy} onClick={()=>setRole(r)}>{roleLabels[r]}</Button>)}</div></div>
        {row&&<div className="grid gap-2"><Label>등록 상태</Label><div role="group" aria-label="등록 상태" className="flex flex-wrap gap-2">{(["pending","inactive"] as const).map(s=><Button key={s} type="button" aria-pressed={status===s} variant={status===s?"default":"outline"} disabled={busy||(s==="pending"&&!available)} onClick={()=>setStatus(s)}>{stateLabels[s]}</Button>)}</div><p className="text-xs text-muted-foreground">비활성화 또는 권한 변경 시 기존 연결 권한이 중지됩니다.</p></div>}
      </form>
      <SheetFooter><Button type="submit" form="admin-registration-form" disabled={busy||!valid}>{busy&&<Spinner aria-hidden="true"/>}{row?"변경사항 저장":"관리자 등록"}</Button><Button type="button" variant="outline" disabled={busy} onClick={onClose}>닫기</Button></SheetFooter>
    </SheetContent>
  </Sheet>;
}
export default function AdminAdministratorRegistry() {
  const [snapshot,setSnapshot]=useState<RegistrationSnapshot|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const [editor,setEditor]=useState<{row:AdminRegistration|null}|null>(null);
  const refreshLock=useRef(false);
  useEffect(()=>{
    const controller=new AbortController();
    void request({action:"list"},controller.signal).then(s=>{if(!controller.signal.aborted)setSnapshot(s);}).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"조회 실패");}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[]);
  async function refresh() {
    if(refreshLock.current||loading||editor)return;
    refreshLock.current=true;setLoading(true);setError("");setMessage("");
    try {setSnapshot(await request({action:"list"}));}
    catch(e){setError(e instanceof Error?e.message:"조회 실패");}
    finally {refreshLock.current=false;setLoading(false);}
  }
  const canEdit=!loading&&!error&&!!snapshot;
  const rows=snapshot?.registrations??[];
  return <AdminContent id="admin-administrators" title="관리자 관리" headerAction={<Button type="button" variant="outline" disabled={loading||!!editor} onClick={()=>void refresh()}>{loading&&<Spinner aria-hidden="true"/>}새로고침</Button>}>
    <div className="space-y-6 pb-8">
      <p className="text-sm text-muted-foreground">최고 관리자 계정을 확인하고 고객사 관리자의 등록 정보를 관리합니다.</p>
      {error&&<Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {message&&<Alert role="status"><AlertDescription>{message}</AlertDescription></Alert>}
      <Card><CardHeader><CardTitle>최고 관리자</CardTitle><CardDescription>기존 Google 최고 관리자 1계정은 변경할 수 없습니다.</CardDescription></CardHeader>
        <CardContent aria-busy={loading} className="flex min-h-9 flex-wrap items-center justify-between gap-2">{loading?<><AdminDataSkeleton className="h-5 w-44"/><AdminDataSkeleton className="h-5 w-12 rounded-4xl"/></>:snapshot&&!error?<><span className="break-all text-sm">{snapshot.rootEmail}</span><Badge>활성</Badge></>:<span className="text-sm text-muted-foreground">확인할 수 없습니다.</span>}</CardContent></Card>
      <Card><CardHeader><div className="flex flex-wrap items-center justify-between gap-2"><CardTitle>고객사 관리자 목록</CardTitle><Button type="button" disabled={!canEdit||!snapshot?.clients.some(c=>canRegisterForClient(c.status))} onClick={()=>{setMessage("");setEditor({row:null});}}>관리자 등록</Button></div><CardDescription>등록 허용 상태는 로그인 가능 조건이며 실제 계정 연결 완료를 뜻하지 않습니다.</CardDescription></CardHeader>
        <CardContent><span role="status" className="sr-only">{loading?"관리자 목록을 불러오는 중입니다.":""}</span>
          {!loading&&(!snapshot||error)?<p className="text-sm text-muted-foreground">목록을 불러오지 못했습니다.</p>:<Table aria-label="고객사 관리자 목록" aria-busy={loading}>
            <TableHeader><TableRow>{["고객사 / 이메일","예정 권한","상태","관리"].map((h,i)=><TableHead scope="col" key={h} className={["min-w-40","min-w-24","min-w-24","min-w-16"][i]}>{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{loading?Array.from({length:snapshot?Math.max(rows.length,1):2},(_,i)=><TableRow aria-hidden="true" key={i}><TableCell><div className="grid gap-1"><AdminDataSkeleton className="h-5 w-24"/><AdminDataSkeleton className="h-4 w-36"/></div></TableCell><TableCell><AdminDataSkeleton className="h-5 w-20 rounded-4xl"/></TableCell><TableCell><AdminDataSkeleton className="h-5 w-16 rounded-4xl"/></TableCell><TableCell><AdminDataSkeleton className="h-9 w-12"/></TableCell></TableRow>):rows.length===0?<TableRow><TableCell colSpan={4} className="h-14 text-center text-muted-foreground">등록된 고객사 관리자가 없습니다.</TableCell></TableRow>:rows.map(r=><TableRow key={r.id}><TableCell><div className="font-medium">{snapshot?.clients.find(c=>c.id===r.clientId)?.displayName??r.clientId}</div><div className="text-xs text-muted-foreground">{r.email}</div></TableCell><TableCell><Badge variant="outline">{roleLabels[r.role]}</Badge></TableCell><TableCell><Badge variant={r.status==="pending"?"secondary":"outline"}>{stateLabels[r.status]}</Badge></TableCell><TableCell><Button type="button" variant="outline" disabled={!canEdit} onClick={()=>{setMessage("");setEditor({row:r});}}>관리</Button></TableCell></TableRow>)}</TableBody>
          </Table>}
        </CardContent></Card>
      <p className="text-xs text-muted-foreground">등록과 변경 이력은 중앙 DB에 기록됩니다. 고객사 로그인은 /client에서 제공되며 업무 기능은 이후 단계에서 연결합니다.</p>
    </div>
    {editor&&snapshot&&<RegistrationEditor key={editor.row?.id??"new"} row={editor.row} snapshot={snapshot} onClose={()=>setEditor(null)} onSaved={s=>{setSnapshot(s);setMessage(editor.row?"등록 정보를 변경했습니다.":"고객사 관리자 등록을 허용했습니다.");setEditor(null);}}/>}
  </AdminContent>;
}
