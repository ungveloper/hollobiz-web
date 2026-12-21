// STEP 09-1: local check of customer work requests through the real server module (app/_lib/client-conversation-writer.ts)
// against a LOCAL PostgreSQL with SQL 01-28 installed. It writes synthetic rows, so it connects only through a unix socket and
// needs a local superuser: never point it at Supabase.
// Usage: PG_SOCKET_DIR=/tmp PG_PORT=54329 PG_DATABASE=base CLIENT_ID=sample_client WRITER_PASSWORD=... node supabase/client-onboarding/local-work-check.mjs
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')+'/';
const require=createRequire(repo+'package.json');
const ts=require('typescript'), pgMod=require('postgres'), realPostgres=pgMod.default??pgMod;
const env=process.env, socketDir=env.PG_SOCKET_DIR, port=env.PG_PORT??'5432', database=env.PG_DATABASE, C=env.CLIENT_ID, writerPassword=env.WRITER_PASSWORD;
if(!socketDir||!database||!C||!writerPassword||!/^[a-z][a-z0-9_]{2,39}$/.test(C)){console.error('Set PG_SOCKET_DIR, PG_DATABASE, CLIENT_ID and WRITER_PASSWORD (local cluster only).');process.exit(2);}
const socket=path.join(socketDir,'.s.PGSQL.'+port);
if(!fs.existsSync(socket)){console.error('No local unix socket at '+socket);process.exit(2);}
const connect=(username,password)=>realPostgres({path:socket,database,username,password,max:1,prepare:false,fetch_types:false,onnotice:()=>undefined,connect_timeout:10});
// Only the connection target is replaced (unix socket, no TLS); every SQL statement, boundary check and parser is the real one.
const wrapped=opts=>connect(opts.username.split('.')[0],opts.password);
const modules=new Map();
function load(name){
 if(modules.has(name))return modules.get(name).exports;
 const src=fs.readFileSync(repo+'app/_lib/'+name+'.ts','utf8');
 const out=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const mod={exports:{}};modules.set(name,mod);
 new Function('require','module','exports',out)(d=>d==='server-only'?{}:d==='postgres'?{__esModule:true,default:wrapped}:d.startsWith('@/app/_lib/')?load(d.slice(11)):require(d),mod,mod.exports);
 return mod.exports;
}
const w=load('client-conversation-writer');
const config={id:C,project:'local',host:'localhost',ca:'unused',password:writerPassword};
const admin=connect(env.PG_ADMIN_USER??'postgres',env.PG_ADMIN_PASSWORD);
const signal=new AbortController().signal;
const owner={actor:'11111111-1111-4111-8111-111111111111',email:'owner@example.com',role:'owner'};
const staff={actor:'22222222-2222-4222-8222-222222222222',email:'staff@example.com',role:'staff'};
const staff2={actor:'33333333-3333-4333-8333-333333333333',email:'staff2@example.com',role:'staff'};
let fails=0;const check=(label,cond,v)=>{if(!cond)fails++;console.log(((cond?'PASS ':'FAIL ')+label).padEnd(64),v===undefined?'':JSON.stringify(v).slice(0,200));};
const id=()=>crypto.randomUUID();
const list=(who,status=null,cursor=null)=>w.listWorkRequests(config,{action:'list',clientId:C,status,cursor},who,signal);
const detail=(who,rid)=>w.readWorkRequest(config,{action:'detail',clientId:C,id:rid},who,signal);
const create=(who,title,extra={})=>w.createWorkRequest(config,{action:'create',clientId:C,kind:'inquiry',title,details:'',dueDate:null,requestId:id(),...extra},who,signal);
const change=(who,rid,expectedVersion,target,extra={})=>w.changeWorkRequestStatus(config,{action:'status',clientId:C,id:rid,expectedVersion,target,note:'',requestId:id(),...extra},who,signal);
const settle=ps=>Promise.allSettled(ps).then(rs=>rs.map(r=>r.status==='fulfilled'?r.value:{error:String(r.reason?.message??r.reason)}));
const tok=' #'+id().slice(0,8);
try{
 const start=await list(owner);
 check('list through writer',Array.isArray(start.items)&&typeof start.counts.open==='number',start.counts);
 // Create with details, due date, line breaks; HTML-looking text is stored as text.
 const a=await create(staff,'주차 문의'+tok,{details:'<b>주차</b> 가능한가요?\n회신 부탁드립니다.',dueDate:'2030-01-15',kind:'booking'});
 check('create',a.status==='ok'&&a.result==='created',a);
 const d=await detail(staff,a.id);
 check('detail as creator (staff)',d.status==='ok'&&d.detail.details==='<b>주차</b> 가능한가요?\n회신 부탁드립니다.'&&d.detail.mine&&JSON.stringify(d.detail.allowedStatuses)==='["cancelled"]'&&d.detail.events.length===1,d.detail);
 const d2=await detail(staff2,a.id);
 check('detail as other staff: read only',d2.status==='ok'&&!d2.detail.mine&&d2.detail.allowedStatuses.length===0);
 check('staff cannot complete',(await change(staff,a.id,'1','done')).status==='not_allowed');
 check('other staff cannot cancel',(await change(staff2,a.id,'1','cancelled')).status==='not_allowed');
 // Two managers act on the same version at the same time: exactly one wins, the other sees stale.
 const race=await settle([change(owner,a.id,'1','in_progress',{note:'확인 중'}),change({...owner,role:'admin',email:'admin@example.com',actor:'44444444-4444-4444-8444-444444444444'},a.id,'1','done')]);
 const won=race.filter(r=>r.status==='ok').length,lost=race.filter(r=>r.status==='stale').length;
 check('concurrent status change: one ok, one stale',won===1&&lost===1,race);
 const after=await detail(owner,a.id);
 check('one status event recorded, version 2',after.detail.version==='2'&&after.detail.events.length===2,after.detail.events.map(e=>e.toStatus));
 // Same request ID twice at once: one created, one replay.
 const rid=id();
 const twin=await settle([create(staff,'재고 확인'+tok,{requestId:rid,kind:'task'}),create(staff,'재고 확인'+tok,{requestId:rid,kind:'task'})]);
 check('same request ID concurrently: created + already_done',twin.filter(r=>r.result==='created').length===1&&twin.filter(r=>r.result==='already_done').length===1&&twin[0].id===twin[1].id,twin);
 const [{n}]=await admin`select count(*)::int as n from ai_work.work_requests where title=${'재고 확인'+tok}`;
 check('only one row for the replayed request',n===1,n);
 // Status replay with the same request ID.
 const k=id();
 const first=await change(owner,twin[0].id,'1','done',{requestId:k,note:'처리 완료'});
 const again=await change(owner,twin[0].id,'1','done',{requestId:k,note:'처리 완료'});
 check('status replay',first.result==='changed'&&again.result==='already_done'&&again.version==='2',[first,again]);
 // Pages of 20, newest first, cursor continues without overlap.
 for(let i=0;i<22;i++)await create(staff2,'일괄 '+i+tok,{kind:'task'});
 const p1=await list(staff2),p2=await list(staff2,null,p1.nextCursor);
 const ids=new Set([...p1.items,...p2.items].map(x=>x.id));
 check('pagination: 20 then the rest, no overlap',p1.items.length===20&&p1.nextCursor&&ids.size===p1.items.length+p2.items.length,[p1.items.length,p2.items.length]);
 const filtered=await list(owner,'done');
 check('status filter',filtered.items.every(x=>x.status==='done')&&filtered.items.some(x=>x.id===twin[0].id));
 // The writer login itself cannot touch the tables.
 const raw=connect(C+'_conv_write',writerPassword);
 const denied=await settle([raw`select * from ai_work.work_requests limit 1`,raw`delete from ai_work.work_request_events`,raw`select ai_work.allowed_work_statuses_v1('owner',true,'open')`]);
 await raw.end({timeout:0});
 check('writer direct read/delete/helper denied',denied.every(r=>r.error&&/permission denied/.test(r.error)),denied);
 // An extra grant breaks the boundary: every call refuses until it is removed.
 await admin.unsafe(`grant select on ai_work.work_requests to ${C}_work_exec`);
 const broken=await settle([list(owner)]);
 await admin.unsafe(`revoke select on ai_work.work_requests from ${C}_work_exec`);
 await admin.unsafe(`grant select(client_id,id,kind,title,details,due_date,status,created_by,created_by_email,created_at,updated_at,version) on ai_work.work_requests to ${C}_work_exec`);
 check('extra grant -> boundary invalid',broken[0].error==='WORK_BOUNDARY_INVALID',broken);
 check('boundary restored',(await list(owner)).items.length>0);
 await admin.unsafe(`grant usage on schema ai_work to anon`);
 const exposed=await settle([list(owner)]);
 await admin.unsafe(`revoke usage on schema ai_work from anon`);
 check('schema exposed to anon -> boundary invalid',exposed[0].error==='WORK_BOUNDARY_INVALID',exposed);
 const [{v}]=await admin`select ai_billing.inspect_installation_v1()::text as v`;
 const inspected=JSON.parse(v);
 check('installation inspector unchanged',inspected.identity===true&&inspected.tables===true&&inspected.isolated===true,inspected);
}catch(e){fails++;console.error('FAIL unexpected',e);}
finally{await admin.end({timeout:0});}
console.log(fails?`${fails} FAIL`:'ALL PASS');
process.exit(fails?1:0);
