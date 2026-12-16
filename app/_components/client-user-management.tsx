"use client";
import { useRef, useState, type FormEvent } from "react";
import { AdminDataSkeleton } from "@/app/_components/admin-data-skeleton";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Badge } from "@/app/_shadcn/components/ui/badge";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Input } from "@/app/_shadcn/components/ui/input";
import { Label } from "@/app/_shadcn/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/app/_shadcn/components/ui/sheet";
import { clientRoleLabel, normalizeClientUserEmail, parseUserRegistrations, type LowerRole, type UserAction, type UserRegistration } from "@/app/_lib/client-user-registration";
const messages: Record<string,string> = { UNAUTHORIZED:"로그인이 만료되었습니다. 다시 로그인해 주세요.", ACCESS_DENIED:"사용자 관리 권한이 없습니다.", REGISTRATION_EXISTS:"이미 등록된 이메일입니다.", PLATFORM_ADMIN_PROTECTED:"등록할 수 없는 계정입니다.", STALE_REGISTRATION:"다른 변경사항이 있습니다. 새로고침 후 다시 확인해 주세요.", INVALID_REQUEST:"입력값을 확인해 주세요." };
export default function ClientUserManagement({clientId,displayName}:{clientId:string;displayName:string}) {
  const [open,setOpen] = useState(false),[rows,setRows] = useState<UserRegistration[] | null>(null);
  const [busy,setBusy] = useState(false),[reading,setReading] = useState(false),[error,setError] = useState("");
  const [email,setEmail] = useState(""),[role,setRole] = useState<LowerRole>("staff");
  const [edit,setEdit] = useState<{id:string;role:LowerRole;status:"pending"|"inactive";version:string}|null>(null);
  const inflight = useRef(false);
  async function run(input:UserAction) {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true); setReading(input.action==="list"); setError("");
    try {
      const res = await fetch("/api/client/users",{method:"POST",cache:"no-store",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
      const j = await res.json();
      const next = res.ok ? parseUserRegistrations(j,clientId) : null;
      if (!next) { setRows(null); setEdit(null); setError(messages[String(j?.code)] ?? "처리하지 못했습니다. 새로고침하여 상태를 확인해 주세요."); return; }
      setRows(next); setEdit(null);
      if (input.action==="create") setEmail("");
    } catch { setRows(null); setEdit(null); setError("연결하지 못했습니다. 새로고침하여 상태를 확인해 주세요."); }
    finally { inflight.current=false; setBusy(false); setReading(false); }
  }
  function onOpen(next:boolean) {
    if (inflight.current) return;
    setOpen(next);
    if (next) { setRows(null); setEdit(null); void run({action:"list",clientId}); }
    else { setRows(null); setError(""); setEdit(null); setEmail(""); }
  }
  function create(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); const mail=normalizeClientUserEmail(email);
    if (mail && rows!==null) void run({action:"create",clientId,email:mail,role});
  }
  return <>
    <Button type="button" variant="outline" size="sm" onClick={()=>onOpen(true)}>사용자 관리</Button>
    <Sheet open={open} onOpenChange={onOpen}>
      <SheetContent side="right">
        <SheetHeader><SheetTitle>{displayName} 사용자 관리</SheetTitle><SheetDescription>직원·일반 사용자만 등록하고 권한을 변경할 수 있습니다.</SheetDescription></SheetHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4">
          <div className="flex items-center justify-between gap-2"><h3 className="font-medium">사용자 목록</h3><Button variant="outline" size="sm" disabled={busy} onClick={()=>void run({action:"list",clientId})}>새로고침</Button></div>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          <div aria-busy={reading} className="grid gap-2">
            {reading ? Array.from({length:rows?.length||2},(_,i)=><div key={i} className="grid gap-2 rounded-lg border p-3"><AdminDataSkeleton className="h-5 w-4/5"/><AdminDataSkeleton className="h-5 w-28"/><AdminDataSkeleton className="h-8 w-20"/></div>) : rows?.length===0 ? <p className="text-muted-foreground">등록된 사용자가 없습니다.</p> : rows?.map(r=><div key={r.id} className="grid gap-2 rounded-lg border p-3">
              <p className="break-all">{r.email}</p><div className="flex flex-wrap gap-1"><Badge variant="secondary">{clientRoleLabel[r.role]}</Badge><Badge variant={r.status==="inactive"?"destructive":"outline"}>{r.status==="inactive"?"비활성":r.linked?"연결 이력 있음":"로그인 대기"}</Badge></div>
              <div><Button size="sm" variant="outline" disabled={busy} onClick={()=>setEdit({id:r.id,role:r.role,status:r.status,version:r.version})}>관리</Button></div>
              {edit?.id===r.id && <div className="grid gap-2 border-t pt-3">
                <div className="flex flex-wrap gap-1">{(["staff","public"] as const).map(k=><Button key={k} size="sm" type="button" variant={edit.role===k?"default":"outline"} aria-pressed={edit.role===k} disabled={busy} onClick={()=>setEdit({...edit,role:k})}>{clientRoleLabel[k]}</Button>)}</div>
                <div className="flex gap-1">{(["pending","inactive"] as const).map(k=><Button key={k} size="sm" type="button" variant={edit.status===k?"default":"outline"} aria-pressed={edit.status===k} disabled={busy} onClick={()=>setEdit({...edit,status:k})}>{k==="pending"?"허용":"비활성"}</Button>)}</div>
                <p className="text-xs text-muted-foreground">권한 변경 시 기존 접근을 중단하며, 허용된 계정은 다시 로그인해야 합니다.</p>
                <div className="flex gap-2"><Button size="sm" disabled={busy||(edit.role===r.role&&edit.status===r.status)} onClick={()=>void run({action:"update",clientId,...edit})}>저장</Button><Button size="sm" variant="outline" disabled={busy} onClick={()=>setEdit(null)}>취소</Button></div>
              </div>}
            </div>)}
          </div>
          <form className="grid gap-3 border-t pt-4" onSubmit={create}>
            <h3 className="font-medium">신규 사용자 등록</h3><Label htmlFor={`user-email-${clientId}`}>Google 이메일</Label><Input id={`user-email-${clientId}`} type="email" maxLength={254} value={email} disabled={busy||rows===null} onChange={e=>setEmail(e.target.value)} required/>
            <div className="flex flex-wrap gap-1">{(["staff","public"] as const).map(k=><Button key={k} size="sm" type="button" variant={role===k?"default":"outline"} aria-pressed={role===k} disabled={busy||rows===null} onClick={()=>setRole(k)}>{clientRoleLabel[k]}</Button>)}</div>
            <Button type="submit" disabled={busy||rows===null||!normalizeClientUserEmail(email)}>사용자 등록</Button><p className="text-xs text-muted-foreground">등록만으로 Auth 계정이 생성되지는 않습니다. 등록된 Google 계정으로 직접 로그인해야 합니다.</p>
          </form>
        </div>
      </SheetContent>
    </Sheet>
  </>;
}
