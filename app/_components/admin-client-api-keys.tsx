"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Badge } from "@/app/_shadcn/components/ui/badge";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Input } from "@/app/_shadcn/components/ui/input";
import { Label } from "@/app/_shadcn/components/ui/label";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { AdminDataSkeleton } from "@/app/_components/admin-data-skeleton";

// STEP 07-1: external API keys for one client. The full key is shown once after issue and kept only in memory.
type Key = { id:string; label:string; status:"active"|"revoked"; createdAt:string; revokedAt:string|null; version:string };
type Body = {action:"list";clientId:string}|{action:"issue";clientId:string;label:string}|{action:"revoke";id:string;expectedVersion:string};
const messages:Record<string,string> = {
  UNAUTHORIZED:"최고 관리자 권한이 필요합니다.", CLIENT_NOT_READY:"현재 고객사 상태에서는 키를 발급할 수 없습니다.", KEY_LIMIT:"사용 중인 키는 고객사당 최대 5개입니다. 사용하지 않는 키를 폐기한 뒤 발급해 주세요.",
  STALE_KEY:"키 상태가 이미 변경되었습니다. 목록을 다시 불러왔습니다.", KEY_CONFLICT:"키 생성이 충돌했습니다. 다시 시도해 주세요.", INVALID_REQUEST:"입력값을 확인해 주세요.",
};
async function request(body:Body):Promise<{keys:Key[];issued?:{id:string;key:string}}> {
  let response:Response, result;
  try { response=await fetch("/api/admin/client-api-keys",{method:"POST",cache:"no-store",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}); result=await response.json(); }
  catch { throw Error("요청 결과를 확인하지 못했습니다. 목록을 다시 불러와 주세요."); }
  if (!response.ok||result?.ok!==true) throw Object.assign(Error(typeof result?.code==="string"&&Object.hasOwn(messages,result.code)?messages[result.code]:"API 키 정보를 처리하지 못했습니다. 목록을 다시 불러와 주세요."),{code:result?.code});
  return result;
}
const hint=(id:string)=>`hbk_${id.replaceAll("-","").slice(0,8)}…`;
const time=(v:string)=>new Date(v).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"});
const validLabel=(v:string)=>v===v.trim()&&[...v].length>=1&&[...v].length<=60&&!/[\u0000-\u001f\u007f-\u009f]/.test(v);

export default function AdminClientApiKeys({clientId,canIssue,busy,onBusy}:{clientId:string;canIssue:boolean;busy:boolean;onBusy:(v:boolean)=>void}) {
  const [keys,setKeys]=useState<Key[]|null>(null);
  const [loading,setLoading]=useState(true);
  const [reload,setReload]=useState(0);
  const [label,setLabel]=useState("");
  const [error,setError]=useState("");
  const [issued,setIssued]=useState<{id:string;key:string}|null>(null);
  const [copied,setCopied]=useState(false);
  const [confirm,setConfirm]=useState<Key|null>(null);
  useEffect(()=>{
    let active=true;
    void request({action:"list",clientId}).then(r=>{if(active){setKeys(r.keys);setError("")}}).catch(e=>{if(active){setKeys(null);setError(e instanceof Error?e.message:"조회 실패")}}).finally(()=>{if(active)setLoading(false)});
    return()=>{active=false};
  },[clientId,reload]);
  function refresh(){setLoading(true);setKeys(null);setReload(n=>n+1)}
  const activeCount=keys?.filter(k=>k.status==="active").length??0;
  const trimmed=label.trim();
  async function issue(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(busy||loading||!validLabel(trimmed))return;
    onBusy(true);setError("");setIssued(null);setCopied(false);setConfirm(null);
    try{const r=await request({action:"issue",clientId,label:trimmed});setKeys(r.keys);setIssued(r.issued??null);setLabel("");}
    catch(err){setError(err instanceof Error?err.message:"발급 실패");refresh();}
    finally{onBusy(false)}
  }
  async function revoke(k:Key){
    if(busy)return;onBusy(true);setError("");
    try{const r=await request({action:"revoke",id:k.id,expectedVersion:k.version});setKeys(r.keys);setConfirm(null);if(issued?.id===k.id)setIssued(null);}
    catch(err){setError(err instanceof Error?err.message:"폐기 실패");setConfirm(null);refresh();}
    finally{onBusy(false)}
  }
  async function copy(){
    if(!issued)return;
    try{await navigator.clipboard.writeText(issued.key);setCopied(true);}catch{setCopied(false);setError("복사하지 못했습니다. 키를 직접 선택해 복사해 주세요.");}
  }
  return <section aria-busy={loading} className="grid min-w-0 gap-3">
    <div className="grid gap-0.5"><div className="flex items-center justify-between gap-2"><h3 className="font-medium text-foreground">외부 API 키</h3><Button variant="outline" size="sm" type="button" disabled={busy||loading} onClick={refresh}>새로고침</Button></div>
      <p className="text-sm text-muted-foreground">고객사 외부 시스템이 공개 등급으로 승인된 지식만 조회할 때 사용합니다. 키는 발급 직후 한 번만 표시되며 서버에는 해시만 저장됩니다. 고객사가 활성 상태일 때만 사용할 수 있습니다.</p></div>
    <span role="status" className="sr-only">{loading?"API 키 목록을 불러오는 중입니다.":""}</span>
    {error&&<Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    {issued&&<Alert role="status"><AlertDescription className="grid gap-2"><span className="font-medium text-foreground">새 키가 발급되었습니다. 지금 복사해 안전한 곳에 보관해 주세요. 이 화면을 닫으면 다시 볼 수 없습니다.</span>
      <code className="block select-all break-all rounded-md bg-muted px-2 py-1.5 font-mono text-xs text-foreground">{issued.key}</code>
      <div className="flex flex-wrap gap-2"><Button type="button" size="sm" onClick={()=>void copy()}>{copied?"복사됨":"복사"}</Button><Button type="button" size="sm" variant="outline" onClick={()=>{setIssued(null);setCopied(false)}}>보관 완료, 숨기기</Button></div></AlertDescription></Alert>}
    {loading?<div className="grid gap-2">{[0,1].map(i=><div key={i} className="flex items-center justify-between gap-2"><div className="grid gap-1"><AdminDataSkeleton className="h-5 w-32"/><AdminDataSkeleton className="h-4 w-48"/></div><AdminDataSkeleton className="h-8 w-14"/></div>)}</div>
    :keys===null?<p className="text-sm text-muted-foreground">API 키 목록을 불러오지 못했습니다. 새로고침해 주세요.</p>
    :keys.length===0?<p className="text-sm text-muted-foreground">발급된 키가 없습니다.</p>
    :<ul className="grid gap-2">{keys.map(k=><li key={k.id} className="grid gap-2 rounded-lg border p-3">
      <div className="flex items-start justify-between gap-2"><div className="grid min-w-0 gap-0.5"><span className="break-words font-medium">{k.label}</span><span className="break-all font-mono text-xs text-muted-foreground">{hint(k.id)}</span>
        <span className="text-xs text-muted-foreground">발급 {time(k.createdAt)}{k.revokedAt&&` · 폐기 ${time(k.revokedAt)}`}</span></div>
        <div className="flex shrink-0 items-center gap-2"><Badge variant={k.status==="active"?"default":"outline"}>{k.status==="active"?"사용 중":"폐기됨"}</Badge>{k.status==="active"&&<Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setConfirm(k)}>폐기</Button>}</div></div>
      {confirm?.id===k.id&&<Alert><AlertDescription>이 키를 폐기할까요? 폐기 즉시 이 키를 쓰는 외부 시스템의 요청이 거절되며 되돌릴 수 없습니다.<div className="mt-2 flex gap-2"><Button type="button" variant="destructive" size="sm" disabled={busy} onClick={()=>void revoke(k)}>{busy&&<Spinner/>}폐기</Button><Button type="button" variant="outline" size="sm" disabled={busy} onClick={()=>setConfirm(null)}>취소</Button></div></AlertDescription></Alert>}
    </li>)}</ul>}
    {canIssue?<form onSubmit={issue} className="grid gap-2">
      <Label htmlFor={`api-key-label-${clientId}`}>새 키 이름</Label>
      <div className="flex gap-2"><Input id={`api-key-label-${clientId}`} autoComplete="off" maxLength={60} placeholder="예: 홈페이지 챗봇" value={label} disabled={busy||loading} onChange={e=>setLabel(e.target.value)} aria-describedby={`api-key-help-${clientId}`} aria-invalid={label!==""&&!validLabel(trimmed)}/>
        <Button type="submit" disabled={busy||loading||keys===null||!validLabel(trimmed)||activeCount>=5}>{busy&&!confirm&&<Spinner/>}발급</Button></div>
      <p id={`api-key-help-${clientId}`} className="text-xs text-muted-foreground">어디에서 쓰는 키인지 알 수 있는 이름 (최대 60자). 사용 중인 키는 최대 5개{keys?` · 현재 ${activeCount}개`:""}.</p>
    </form>:<p className="text-xs text-muted-foreground">현재 고객사 상태에서는 새 키를 발급할 수 없습니다.</p>}
  </section>;
}
