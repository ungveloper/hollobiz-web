"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/app/_shadcn/components/ui/sheet";
import { installationBadge, type InstallationRecord, type InstallationVerification } from "@/app/_lib/client-installation-status";
import { AdminDataSkeleton } from "@/app/_components/admin-data-skeleton";
import AdminClientApiKeys from "@/app/_components/admin-client-api-keys";
import { Separator } from "@/app/_shadcn/components/ui/separator";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Input } from "@/app/_shadcn/components/ui/input";
import { Label } from "@/app/_shadcn/components/ui/label";
import { Badge } from "@/app/_shadcn/components/ui/badge";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { validNewClientId } from "@/app/_lib/client-registry-validation";
import { isBudgetClient, parseBudgetUsd, type BudgetAction } from "@/app/_lib/client-budget-input";
import { approximateKrw } from "@/app/_lib/client-krw-display";
import type { UsdKrwRate } from "@/app/_lib/admin-exchange-rate";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/_shadcn/components/ui/table";

type Client = { id:string; display_name:string; status:string; installations:InstallationRecord[]; last_check?:InstallationVerification|null };
type Budget = { monthStart:string; limitNanoUsd:string|null; limitUsd:string|null; knownEstimatedUsd:string; requestCount:string; pendingCount:string; unavailableCount:string; heldReservationUsd:string; unreservedUnresolvedCount:string; remainingAfterReservationsUsd:string|null; hasUnresolvedCosts:boolean };
type UsageBucket = {periodStart:string;requestCount:string;knownTotalTokens:string;unknownUsageCount:string;knownEstimatedUsd:string;totalEstimatedUsd:string|null};
type Result = { budget:Budget|null; usage?:{daily:UsageBucket[];monthly:UsageBucket[]}|null; configuration:{model:string|null;openaiConfigured:boolean;supabaseConfigured:boolean} };
const messages:Record<string,string> = {UNAUTHORIZED:"최고 관리자 권한이 필요합니다.",STALE_BUDGET:"예산이 다른 곳에서 변경되었습니다. 다시 조회해 주세요.",MONTH_CHANGED:"월이 변경되었습니다. 다시 조회해 주세요.",CLIENT_NOT_READY:"고객사 연결이 준비되지 않았습니다.",CONNECTION_REVERIFY_REQUIRED:"연결 설정이 검증되지 않았거나 변경되었습니다. 연결 검증을 먼저 실행해 주세요."};
async function request(input:BudgetAction):Promise<Result> {
  let response: Response, result;
  try { response=await fetch("/api/admin/client-budget",{method:"POST",cache:"no-store",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
  result=await response.json(); } catch { throw Error("예산 요청 결과를 확인할 수 없습니다. 다시 조회해 주세요."); }
  if (!response.ok || result?.ok!==true) throw Error(typeof result?.code==="string"&&Object.hasOwn(messages,result.code)?messages[result.code]:"예산 데이터를 처리하지 못했습니다. 다시 조회해 주세요.");
  return result;
}
const format = (value:string|null) => value===null ? "—" : `$${value}`;
type Verification = InstallationVerification;
async function connectionRequest(body:{action:"rate"}|{action:"verify";clientId:string}|{action:"activate"|"suspend";clientId:string;expectedStatus:string}) {
  const r=await fetch("/api/admin/client-connection",{method:"POST",cache:"no-store",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const j=await r.json();if(!r.ok||j?.ok!==true)throw Error(j?.code==="CONNECTION_REVERIFY_REQUIRED"?"최근 연결 검증이 필요합니다. 연결 검증 후 다시 시도해 주세요.":"연결 또는 상태 변경 결과를 확인하지 못했습니다. 목록을 다시 조회해 주세요.");return j;
}
function Money({value,rate,rateLoading,empty="—"}:{value:string|null;rate:number|null;rateLoading:boolean;empty?:string}) {
  const krw=approximateKrw(value,rate);
  return <><span>{value===null?empty:format(value)}</span>{value!==null&&rateLoading&&!rate?<AdminDataSkeleton className="h-4 w-20 self-center"/>:krw!==null&&<span className="text-xs font-normal text-muted-foreground">(약 {krw})</span>}</>;
}
const statuses:Record<string,string>={draft:"등록 준비",provisioning:"설치 진행",active:"활성",suspended:"중지",failed:"오류",archived:"보관"};
function BudgetPanel({id,status,dirty,onDirty,busy,onBusy,children,close,closeConfirmation,lastCheck,onVerified}:{id:string;status:string;dirty:boolean;onDirty:(v:boolean)=>void;busy:boolean;onBusy:(v:boolean)=>void;children:ReactNode;close:()=>void;closeConfirmation:ReactNode;lastCheck:Verification|null;onVerified:()=>Promise<void>}) {
  const [data,setData]=useState<Result|null>(null);
  const [amount,setAmount]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [loading,setLoading]=useState(status!=="suspended");
  const [mustRefresh,setMustRefresh]=useState(false);
  const [reload,setReload]=useState(0);
  const [usagePeriod,setUsagePeriod]=useState<"daily"|"monthly">("daily");
  const [usageCounts,setUsageCounts]=useState(()=>{const kst=new Date(Date.now()+9*60*60*1000);return {daily:kst.getUTCDate(),monthly:kst.getUTCMonth()+1}});
  const [rate,setRate]=useState<UsdKrwRate|null>(null);
  const [rateLoading,setRateLoading]=useState(true);
  const [verification,setVerification]=useState<Verification|null>(lastCheck);
  const [checking,setChecking]=useState(false);
  const [checkError,setCheckError]=useState(false);
  const [confirmStatus,setConfirmStatus]=useState<"activate"|"suspend"|null>(null);
  const suspended=status==="suspended";
  const canActivate=["draft","provisioning","suspended"].includes(status);
  const canSuspend=status==="active"||(isBudgetClient(id)&&status==="provisioning");
  async function changeState(action:"activate"|"suspend"){
    if(busy||dirty||loading)return;onBusy(true);setError("");setConfirmStatus(null);
    try{await connectionRequest({action,clientId:id,expectedStatus:status});await onVerified();}
    catch(e){setError(e instanceof Error?e.message:"상태 변경 실패");}
    finally{onBusy(false);}
  }
  useEffect(()=>{
    let active=true;
    void connectionRequest({action:"rate"}).then(r=>{if(active)setRate(r.rate??null)}).catch(()=>{if(active)setRate(null)}).finally(()=>{if(active)setRateLoading(false)});
    return()=>{active=false};
  },[reload]);
  async function verify(){
    if(checking||busy)return;
    setChecking(true);setCheckError(false);onBusy(true);
    try{const r=await connectionRequest({action:"verify",clientId:id});if(r.verification?.clientId!==id||r.synchronized!==true)throw Error();setVerification(r.verification);await onVerified();if(validNewClientId(id)&&!suspended)refresh();}
    catch{setCheckError(true)}finally{setChecking(false);onBusy(false)}
  }
  useEffect(()=>{
    let active=true;
    if(suspended)return()=>{active=false};
    void request({action:"read",clientId:id}).then(r=>{if(active){setData(r);if(r.usage)setUsageCounts({daily:r.usage.daily.length,monthly:r.usage.monthly.length});setError("");}}).catch(e=>{if(active)setError(e instanceof Error?e.message:"조회 실패");}).finally(()=>{if(active)setLoading(false)});
    return()=>{active=false};
  },[id,reload,suspended]);
  function refresh(){setRate(null);setRateLoading(true);setData(null);setLoading(true);setMustRefresh(false);setError("");setNotice("");setAmount("");onDirty(false);setReload(n=>n+1)}
  const budget=data?.budget;
  const parsed=parseBudgetUsd(amount);
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!budget||parsed===null||busy||loading||!dirty||mustRefresh)return;
    onBusy(true);setError("");setNotice("");
    try{
      const r=await request({action:"save",clientId:id,monthStart:budget.monthStart,expectedNano:budget.limitNanoUsd,limitNano:parsed});
      setData(r);setAmount("");onDirty(false);setNotice(r.budget?"월간 예산을 저장했습니다.":"저장은 완료됐지만 재조회가 필요합니다.");
    }catch(e){setMustRefresh(true);setError(e instanceof Error?e.message:"저장 결과를 확인할 수 없습니다. 다시 조회해 주세요.");}
    finally{onBusy(false)}
  }
  return <>
    <div className="grid min-h-0 flex-1 auto-rows-min gap-6 overflow-y-auto overscroll-contain px-4">
    {children}
    <Separator/>
    <section className="grid gap-3"><h3 className="font-medium">고객사 이용 상태</h3><p className="text-xs text-muted-foreground">활성화에는 최근 5분 이내의 성공한 연결 검사가 필요합니다. 중지 후에는 재검증해야 합니다. 예산이 미설정되거나 부족하면 활성 상태에서도 AI 요청은 차단됩니다. 이미 예약된 요청은 정산됩니다.</p><div className="flex flex-wrap gap-2">{canActivate&&<Button type="button" disabled={busy||loading||dirty} onClick={()=>setConfirmStatus("activate")}>활성화</Button>}{canSuspend&&<Button type="button" variant="outline" disabled={busy||loading||dirty} onClick={()=>setConfirmStatus("suspend")}>이용 중지</Button>}</div>{confirmStatus&&<Alert><AlertDescription>{confirmStatus==="activate"?"이 고객사의 AI 이용을 활성화할까요?":"이 고객사의 신규 AI 요청을 중지할까요?"}<div className="mt-2 flex gap-2"><Button type="button" disabled={busy} onClick={()=>void changeState(confirmStatus)}>확인</Button><Button type="button" variant="outline" disabled={busy} onClick={()=>setConfirmStatus(null)}>취소</Button></div></AlertDescription></Alert>}</section>
    <Separator/>
    {error&&<Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    {notice&&<Alert role="status"><AlertDescription>{notice}</AlertDescription></Alert>}
    <span role="status" className="sr-only">{loading?"예산 및 연결 설정을 불러오는 중입니다.":checking?"연결을 검사하는 중입니다.":rateLoading?"기준환율을 불러오는 중입니다.":""}</span>
    <section aria-busy={loading||checking} className="grid min-w-0 gap-3"><div className="grid gap-0.5"><h3 className="font-medium text-foreground">서버 연결 설정</h3><p className="text-sm text-muted-foreground">서버 환경변수 설정과 실제 연결 검사 결과를 구분합니다. 비밀값은 표시하지 않습니다. 설정 변경은 서버 환경변수에서 관리합니다.</p></div>
      <div className="flex items-center justify-between gap-2"><span>Supabase 설정</span>{loading?<AdminDataSkeleton className="h-5 w-16 rounded-4xl"/>:<Badge variant={data?.configuration.supabaseConfigured?"secondary":"outline"}>{data?data.configuration.supabaseConfigured?"설정 있음":"미설정":"확인 불가"}</Badge>}</div>
      <div className="flex items-center justify-between gap-2"><span>OpenAI 설정</span>{loading?<AdminDataSkeleton className="h-5 w-16 rounded-4xl"/>:<Badge variant={data?.configuration.openaiConfigured?"secondary":"outline"}>{data?data.configuration.openaiConfigured?"설정 있음":"미설정":"확인 불가"}</Badge>}</div>
      <div className="flex items-center justify-between gap-2"><span>AI 모델</span>{loading?<AdminDataSkeleton className="h-5 w-28"/>:<span className="break-all text-muted-foreground">{data?.configuration.model??"—"}</span>}</div>
      <Separator/>
      <div className="flex items-center justify-between gap-2"><span className="font-medium">실제 연결 검사</span><Button type="button" variant="outline" disabled={checking||busy||loading||dirty} onClick={()=>void verify()}>{checking&&<Spinner/>}연결 검증</Button></div>
      {checkError&&<Alert variant="destructive"><AlertDescription>연결 검사 또는 중앙 결과 저장 여부를 확인하지 못했습니다. 목록을 다시 조회해 주세요.</AlertDescription></Alert>}
      {([["비용 DB 및 제한 권한",verification?.billing],["학습 DB 및 고객사 격리",verification?.knowledge],["예산 관리 전용 연결",verification?.budgetManager],["OpenAI 모델 조회 권한",verification?.model]] as const).map(([label,ok])=><div key={label} className="flex items-center justify-between gap-2"><span>{label}</span>{checking?<AdminDataSkeleton className="h-5 w-16 rounded-4xl"/>:<Badge variant={ok===true?"default":ok===false?"destructive":"outline"}>{ok===true?"검증 완료":ok===false?"검증 실패":"확인 전"}</Badge>}</div>)}
      {checking?<AdminDataSkeleton className="h-4 w-52 max-w-full"/>:verification&&<p className="text-xs text-muted-foreground">검사 시각: {new Date(verification.checkedAt).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})} (한국 시간)</p>}
      <p className="text-xs text-muted-foreground">모델 조회는 답변 생성이나 결제 가능 여부를 보장하지 않습니다. 최근 검사 결과는 중앙 DB에 저장되며 목록에 반영됩니다. 설치 이력 및 활성화 상태는 변경하지 않습니다.</p>
    </section>
    <Separator/>
    {suspended?<p className="text-sm text-muted-foreground">중지 중에는 예산 및 사용량 조회·저장이 차단됩니다. 재활성화 후 확인해 주세요.</p>:<>
    <section aria-busy={loading} className="grid min-w-0 gap-4"><div className="grid gap-0.5"><div className="flex items-center justify-between gap-2"><h3 className="font-medium text-foreground">월간 AI 예산</h3><Button variant="outline" size="sm" type="button" disabled={busy||loading||(dirty&&!mustRefresh)} onClick={refresh}>새로고침</Button></div>{loading?<AdminDataSkeleton className="h-5 w-40"/>:<p className="text-sm text-muted-foreground">{budget?`${budget.monthStart.slice(0,7)} · 한국 시간 · USD`:"한국 시간 기준 현재 월"}</p>}</div>
      {(loading||budget)?<>
        <dl className="grid grid-cols-2 gap-3 break-words">
          {([["월간 예산",budget?.limitUsd],["확인된 예상 비용",budget?.knownEstimatedUsd],["보류 예약액",budget?.heldReservationUsd],["예약 반영 잔액",budget?.remainingAfterReservationsUsd]] as const).map(([label,value])=><div key={label} className="min-w-0 space-y-1"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="flex min-h-10 flex-wrap content-start items-baseline gap-x-1 break-all font-medium tabular-nums">{loading?<><AdminDataSkeleton className="h-5 w-24 max-w-full"/><AdminDataSkeleton className="h-4 w-16 self-center"/></>:<Money value={value??null} rate={rate?.rate??null} rateLoading={rateLoading} empty={label==="월간 예산"?"미설정":"—"}/>}</dd></div>)}
          {[["전체 요청",budget?.requestCount],["미확인 비용 건수",budget?(BigInt(budget.pendingCount)+BigInt(budget.unavailableCount)).toString():null]].map(([label,value])=><div key={label} className="min-w-0 space-y-1"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="min-h-5 break-all font-medium tabular-nums">{loading?<AdminDataSkeleton className="h-5 w-12"/>:value}</dd></div>)}
        </dl>
        {rateLoading&&!rate?<AdminDataSkeleton className="h-4 w-full max-w-80"/>:<p className="min-h-4 text-xs text-muted-foreground">{rate?`USD 1 = ${rate.rate.toLocaleString("ko-KR",{maximumFractionDigits:4})}원 · ${rate.date} 기준${rate.cachedAfterFailure?" (최근 조회 실패로 이전 값 사용)":""} · 참고용`:"환율 조회 불가 · USD 기준 표시"} {rate&&<a href="https://frankfurter.dev/" target="_blank" rel="noreferrer" className="underline underline-offset-2">Frankfurter</a>}</p>}
        {budget?.hasUnresolvedCosts&&<Alert><AlertDescription>{budget.unreservedUnresolvedCount!=="0"?"예약되지 않은 미확인 비용이 있어 예산을 설정해도 AI 호출이 차단됩니다.":"미확인 비용과 보류 예약액이 있습니다. 표시된 비용은 공급자 확정 청구액이 아닙니다."}</AlertDescription></Alert>}
        <Separator/>
        <form id="client-budget-form" onSubmit={save} className="grid gap-3">
          <Label htmlFor="client-budget-amount">새 월간 예산 (USD)</Label>
          <Input id="client-budget-amount" inputMode="decimal" autoComplete="off" placeholder="예: 10.00" maxLength={10} value={amount} disabled={busy||loading||!budget} onChange={e=>{setAmount(e.target.value);onDirty(e.target.value!=="")}} aria-describedby="client-budget-help" aria-invalid={dirty&&parsed===null}/>
          {parsed!==null&&rate&&<p className="text-xs text-muted-foreground">환산 예상: 약 {approximateKrw(amount,rate.rate)}</p>}
          <p id="client-budget-help" className="text-xs text-muted-foreground">0~1,000,000 USD, 소수점 둘째 자리까지. 0 USD는 신규 요청을 차단합니다. 이번 달에만 적용되며, 이미 예약된 요청이나 기존 비용은 변경하지 않습니다.</p>
        </form>
      </>:<p className="text-muted-foreground">예산을 불러오지 못했습니다. 새로고침해 주세요.</p>}
    </section>
    <Separator/>
    <section aria-busy={loading} className="grid min-w-0 gap-3">
      <div className="flex items-center justify-between gap-2"><h3 className="font-medium">AI 사용량</h3><div className="flex gap-1"><Button size="sm" variant={usagePeriod==="daily"?"default":"outline"} type="button" onClick={()=>setUsagePeriod("daily")}>일별</Button><Button size="sm" variant={usagePeriod==="monthly"?"default":"outline"} type="button" onClick={()=>setUsagePeriod("monthly")}>월별</Button></div></div>
      <p className="text-xs text-muted-foreground">한국 시간 · 현재 월 일별 / 올해 월별 · 확인된 예상 비용 및 토큰 합계. 미확인 비용은 0으로 계산하지 않습니다.</p>
      {loading||data?.usage?<Table><TableHeader><TableRow><TableHead>기간</TableHead><TableHead>요청</TableHead><TableHead>토큰</TableHead><TableHead>예상 비용</TableHead></TableRow></TableHeader><TableBody>{loading?Array.from({length:usageCounts[usagePeriod]},(_,i)=><TableRow key={i}>{["w-20","w-8","w-12","w-24"].map(w=><TableCell key={w}><AdminDataSkeleton className={`h-5 ${w}`}/></TableCell>)}</TableRow>):data?.usage?.[usagePeriod].slice().reverse().map(b=><TableRow key={b.periodStart}><TableCell>{usagePeriod==="monthly"?b.periodStart.slice(0,7):b.periodStart}</TableCell><TableCell>{b.requestCount}</TableCell><TableCell>{b.knownTotalTokens}{b.unknownUsageCount!=="0"&&<span className="block text-xs text-muted-foreground">일부 미확인</span>}</TableCell><TableCell><div className="grid gap-1"><Money value={b.knownEstimatedUsd} rate={rate?.rate??null} rateLoading={rateLoading}/>{b.totalEstimatedUsd===null&&<span className="text-xs text-muted-foreground">총비용 미확인</span>}</div></TableCell></TableRow>)}</TableBody></Table>:<p className="text-sm text-muted-foreground">사용량을 불러오지 못했습니다. 연결 검증 또는 새로고침 후 확인해 주세요.</p>}
    </section>
    </>}
    </div>
    <SheetFooter className="shrink-0">
      {closeConfirmation}
      {!suspended&&<Button size="sm" type="submit" form="client-budget-form" disabled={!budget||busy||loading||!dirty||parsed===null||mustRefresh}>{busy&&dirty&&<Spinner/>}예산 저장</Button>}
      {dirty&&<Button variant="outline" size="sm" type="button" disabled={busy} onClick={()=>{setAmount("");onDirty(false);setError("")}}>입력 취소</Button>}
      <Button variant="outline" size="sm" type="button" disabled={busy} onClick={close}>닫기</Button>
    </SheetFooter>
  </>
}
export default function AdminClientBudgetSheet({client,onClose,onVerified}:{client:Client;onClose:()=>void;onVerified:()=>Promise<void>}) {
  const [dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[confirmClose,setConfirmClose]=useState(false);
  const supported=(isBudgetClient(client.id)&&["provisioning","active","suspended"].includes(client.status))||(validNewClientId(client.id)&&["draft","provisioning","active","suspended"].includes(client.status));
  function close(){if(busy)return;if(dirty){setConfirmClose(true);return;}onClose()}
  const installation = <section className="grid min-w-0 gap-3"><div className="grid gap-0.5"><h3 className="font-medium text-foreground">DB 설치 상태</h3><p className="text-sm text-muted-foreground">설치 이력과 마지막 연결 검사 결과를 구분합니다. 검사 성공은 활성화를 의미하지 않습니다.</p></div>
          {client.installations.map(i=>{const badge=installationBadge(i,client.last_check);return <div key={i.component} className="flex items-center justify-between gap-2"><div className="grid gap-0.5"><span>{i.component==="billing"?"비용 및 예산 DB":"AI 학습 DB"} v{i.schema_version}</span><span className="text-xs text-muted-foreground">설치 기록: {badge.installed}</span></div><Badge variant={badge.variant}>{badge.label}</Badge></div>})}
        </section>;
  const apiKeys = <AdminClientApiKeys clientId={client.id} canIssue={["draft","provisioning","active"].includes(client.status)} busy={busy} onBusy={setBusy}/>;
  const confirmation = confirmClose&&dirty&&<Alert><AlertDescription>저장하지 않은 예산 입력값이 있습니다.<div className="mt-2 flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={()=>setConfirmClose(false)}>계속 편집</Button><Button type="button" variant="destructive" disabled={busy} onClick={onClose}>변경 취소 후 닫기</Button></div></AlertDescription></Alert>;
  return <Sheet open onOpenChange={open=>{if(!open)close()}}>
    <SheetContent side="right" className="data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-xl" showCloseButton={!busy}>
      <SheetHeader className="shrink-0 pr-12"><SheetTitle className="break-words">{client.display_name}</SheetTitle><SheetDescription className="break-all">{client.id}</SheetDescription><div className="mt-1"><Badge variant={client.status==="failed"?"destructive":client.status==="active"?"default":"secondary"}>{statuses[client.status]??client.status}</Badge></div></SheetHeader>
      {supported?<BudgetPanel key={`${client.id}:${client.status}`} id={client.id} status={client.status} dirty={dirty} onDirty={v=>{setDirty(v);if(!v)setConfirmClose(false)}} busy={busy} onBusy={setBusy} close={close} closeConfirmation={confirmation} lastCheck={client.last_check??null} onVerified={onVerified}>{installation}<Separator/>{apiKeys}</BudgetPanel>:<>
        <div className="grid min-h-0 flex-1 auto-rows-min gap-6 overflow-y-auto overscroll-contain px-4">
          {installation}
          <Separator/>
          {apiKeys}
          <Alert><AlertDescription>현재 고객사 상태에서는 예산 관리 및 연결 검사를 할 수 없습니다.</AlertDescription></Alert>
        </div>
        <SheetFooter className="shrink-0"><Button variant="outline" size="sm" type="button" disabled={busy} onClick={close}>닫기</Button></SheetFooter>
      </>}
    </SheetContent>
  </Sheet>
}
