// STEP 06E-3: local concurrency check for the learning review flow (approve, reject, resolve, restore).
// Runs the real server module (app/_lib/client-conversation-writer.ts) against a LOCAL PostgreSQL with SQL 01-27 installed.
// It writes synthetic rows, so it connects only through a unix socket and needs a local superuser: never point it at Supabase.
// Usage: PG_SOCKET_DIR=/tmp PG_PORT=54329 PG_DATABASE=base CLIENT_ID=sample_client WRITER_PASSWORD=... node supabase/client-onboarding/local-race-check.mjs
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
const tok=' #'+crypto.randomUUID().slice(0,8), out=(label,v)=>console.log(label.padEnd(48),v===undefined?'':JSON.stringify(v)), actor='11111111-1111-4111-8111-111111111111';
const other='33333333-3333-4333-8333-333333333333';
let fails=0;const check=(label,cond,v)=>{if(!cond)fails++;out((cond?'PASS ':'FAIL ')+label,v);};
const proposer=other;
const fact=(ev,cat,kind,targets)=>({format:'learning_fact_v3',intent:'learning',category:cat,fact:{evidence:ev,suggested_minimum_role:'public',uncertain:false},comparison:{kind,targets,exactDuplicateIds:[],normalizedDuplicateIds:[],snapshotFingerprint:'a'.repeat(64)},attributes:[]});
// Seed: one active entry with revisions 1,2 (current 2) and one open proposal updating it from revision 2.
async function seed(i){
 const ids={cv:crypto.randomUUID(),u:crypto.randomUUID(),ec:crypto.randomUUID(),e:crypto.randomUUID(),r:crypto.randomUUID(),it:crypto.randomUUID()};
 await admin.begin(async s=>{
  await s`insert into ai_knowledge.conversations(id,client_id,actor_user_id,mode) values(${ids.cv},${C},${proposer},'auto')`;
  await s`insert into ai_knowledge.conversation_messages(id,client_id,conversation_id,seq,role,content,intent) values(${ids.u},${C},${ids.cv},1,'user','진료 시간 변경','learning')`;
  await s`insert into ai_knowledge.categories(id,client_id,key,status) values(${ids.ec},${C},${'race'+i+tok},'draft')`;
  await s`insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(${C},${ids.ec},1,${'진료 안내 '+i+tok},'public',${proposer},now()-interval '3 days')`;
  await s`update ai_knowledge.categories set current_revision_no=1,status='active' where id=${ids.ec}`;
  await s`insert into ai_knowledge.knowledge_entries(id,client_id,category_id,status) values(${ids.e},${C},${ids.ec},'draft')`;
  await s`insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(${C},${ids.e},1,'진료',${'오전 9시 '+i+tok},'public',${proposer},now()-interval '3 days'),(${C},${ids.e},2,'진료',${'오전 10시 '+i+tok},'public',${proposer},now()-interval '2 days')`;
  await s`update ai_knowledge.knowledge_entries set current_revision_no=2,status='active' where id=${ids.e}`;
  await s`insert into ai_knowledge.change_requests(id,client_id,conversation_id,source_message_id,proposed_by,status,version,created_at) values(${ids.r},${C},${ids.cv},${ids.u},${proposer},'pending',1,now()-interval '1 day')`;
  await s`insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(${ids.it},${C},${ids.r},'entry','create',${s.json(fact('오전 11시 '+i+tok,{category_id:ids.ec,new_category_name:null,base_revision_no:1},'update',[{entryId:ids.e,baseRevisionNo:2}]))},'public','owner','pending',${ids.it})`;
 });
 return ids;
}
const approve=(ids,rid=crypto.randomUUID())=>w.approveConversationReview(config,{clientId:C,reviewId:ids.r,requestVersion:'1',requestId:rid,items:[{itemId:ids.it,minimumRole:'public',edit:{content:'오전 11시 진료'+tok+ids.r.slice(0,4),action:'update',target:{entryId:ids.e,revisionNo:2},categoryName:null}}]},actor,signal);
const reject=(ids)=>w.decideConversationReview(config,{clientId:C,kind:'proposal',reviewId:ids.r,requestVersion:'1',requestId:crypto.randomUUID(),reason:'경합 테스트'},actor,signal);
const restore=(ids)=>w.restoreKnowledgeRevision(config,{clientId:C,entryId:ids.e,expectedRevisionNo:2,restoreRevisionNo:1,requestId:crypto.randomUUID()},actor,signal);
const ok=r=>r.status==='ok'&&(r.result==='approved'||r.result==='rejected'||r.result==='restored');
const tally={};const note=(k,v)=>{tally[k]??={};const s=JSON.stringify(v);tally[k][s]=(tally[k][s]??0)+1;};
const N=Number(process.env.N??8);
try{
 for(let i=0;i<N;i++){
  // A. approve vs restore on the same entry pointer.
  let ids=await seed('a'+i);
  let [a,b]=await Promise.all(i%2?[approve(ids),restore(ids)]:[restore(ids),approve(ids)].reverse());
  note('A approve|restore',[a.status+'/'+(a.result??a.reason),b.status+'/'+(b.result??b.reason)]);
  const [{cur,max,cnt}]=await admin`select e.current_revision_no cur,max(r.revision_no)::int max,count(*)::int cnt from ai_knowledge.knowledge_entries e join ai_knowledge.knowledge_revisions r on r.entry_id=e.id where e.id=${ids.e} group by e.current_revision_no`;
  check('A'+i+' exactly one wins, chain 1..3',[ok(a),ok(b)].filter(Boolean).length===1&&cur===3&&max===3&&cnt===3,[a,b]);
  // B. approve vs reject on the same review.
  ids=await seed('b'+i);
  [a,b]=await Promise.all([approve(ids),reject(ids)]);
  note('B approve|reject',[a.status+'/'+(a.result??a.reason),b.status+'/'+(b.result??'')]);
  const [{st}]=await admin`select status st from ai_knowledge.change_requests where id=${ids.r}`;
  check('B'+i+' exactly one decision',[ok(a),ok(b)].filter(Boolean).length===1&&(ok(a)?st==='approved':st==='rejected'),[a,b,st]);
  // C. two approvals of the same review with different request ids.
  ids=await seed('c'+i);
  [a,b]=await Promise.all([approve(ids),approve(ids)]);
  note('C approve|approve',[a.status+'/'+(a.result??a.reason),b.status+'/'+(b.result??b.reason)].sort());
  const [{n}]=await admin`select count(*)::int n from ai_knowledge.knowledge_revisions where entry_id=${ids.e}`;
  check('C'+i+' single approval, one new revision',[ok(a),ok(b)].filter(Boolean).length===1&&n===3,[a,b,n]);
  // F. reject vs reject.
  ids=await seed('f'+i);
  [a,b]=await Promise.all([reject(ids),reject(ids)]);
  note('F reject|reject',[a.status+'/'+(a.result??''),b.status+'/'+(b.result??'')].sort());
  check('F'+i+' single rejection',[ok(a),ok(b)].filter(Boolean).length===1,[a,b]);
  // G. same restore request sent twice at once: one restores, the other replays.
  ids=await seed('g'+i);const gk=crypto.randomUUID();
  const gr=()=>w.restoreKnowledgeRevision(config,{clientId:C,entryId:ids.e,expectedRevisionNo:2,restoreRevisionNo:1,requestId:gk},actor,signal);
  [a,b]=await Promise.all([gr(),gr()]);
  note('G restore same id x2',[a.status+'/'+a.result,b.status+'/'+b.result].sort());
  const [{gn}]=await admin`select count(*)::int gn from ai_knowledge.knowledge_revisions where entry_id=${ids.e}`;
  check('G'+i+' one restore, one replay',[a.result,b.result].sort().join()==='already_done,restored'&&gn===3,[a,b]);
  // H. overflow resolve twice at once.
  const m=crypto.randomUUID();
  await admin`insert into ai_knowledge.conversation_messages(id,client_id,conversation_id,seq,role,content,intent) values(${m},${C},${ids.cv},2,'user','긴 원문','review_overflow')`;
  const rs=()=>w.decideConversationReview(config,{clientId:C,kind:'overflow',reviewId:m,requestVersion:null,requestId:crypto.randomUUID(),reason:null},actor,signal);
  [a,b]=await Promise.all([rs(),rs()]);
  note('H resolve|resolve',[a.status+'/'+(a.result??''),b.status+'/'+(b.result??'')].sort());
  const [{hn}]=await admin`select count(*)::int hn from ai_knowledge.audit_events where target_id=${m}`;
  check('H'+i+' single resolve record',[a,b].filter(r=>r.status==='ok'&&r.result==='resolved').length===1&&hn===1,[a,b,hn]);
 }
 // I. category archived between list and restore → stale/category, nothing written.
 const ci=await seed('i');
 await admin`update ai_knowledge.categories set status='archived' where id=${ci.ec}`;
 const ir=await restore(ci);const [{inn}]=await admin`select count(*)::int inn from ai_knowledge.knowledge_revisions where entry_id=${ci.e}`;
 check('I archived category blocks restore',ir.status==='stale'&&ir.reason==='category'&&inn===2,ir);
 // D. restore first, then approval based on the old pointer is refused; history shows the moved pointer.
 const ids=await seed('d');
 const r1=await restore(ids);const ap=await approve(ids);
 check('D restore then stale approve refused',r1.status==='ok'&&ap.status==='stale',ap);
 const rj=await reject(ids);check('D stale proposal can still be rejected',rj.status==='ok'&&rj.result==='rejected',rj);
 const hd=await w.readConversationReviewHistoryDetail(config,{clientId:C,kind:'proposal',reviewId:ids.r},signal);
 check('D history detail readable after restore',hd.status==='ok'&&hd.history.result==='rejected',hd.status);
 // E. approve, then restore the pre-approval revision, then history shows the approval and current pointer.
 const e=await seed('e');const ea=await approve(e);
 const er=await w.restoreKnowledgeRevision(config,{clientId:C,entryId:e.e,expectedRevisionNo:3,restoreRevisionNo:2,requestId:crypto.randomUUID()},actor,signal);
 const eh=await w.readConversationReviewHistoryDetail(config,{clientId:C,kind:'proposal',reviewId:e.r},signal);
 const ev=await w.readKnowledgeRevisions(config,{clientId:C,entryId:e.e},signal);
 check('E approve → restore → history/versions consistent',ea.status==='ok'&&er.status==='ok'&&er.revisionNo===4&&eh.history.items[0].result.revisionNo===3&&eh.history.items[0].result.currentRevisionNo===4&&ev.entry.revisions[0].restoredFrom?.revisionNo===2,{er,item:eh.history.items[0].result,top:ev.entry.revisions[0].restoredFrom});
 // Global invariants for the whole tenant.
 const bad=await admin`select e.id from ai_knowledge.knowledge_entries e left join ai_knowledge.knowledge_revisions r on r.entry_id=e.id where e.status<>'draft' group by e.id,e.current_revision_no having e.current_revision_no is distinct from max(r.revision_no) or count(r.*)<>max(r.revision_no)`;
 check('every entry: pointer = max revision, no gaps',bad.length===0,bad.length);
 const dup=await admin`select correlation_id from ai_knowledge.audit_events where action='knowledge.revision.restore' group by client_id,correlation_id having count(*)>1`;
 check('no duplicate restore audits',dup.length===0);
 const [{insp}]=await admin`select ai_billing.inspect_installation_v1() insp`;
 check('installation inspector',insp.tables&&insp.identity&&insp.isolated,insp);
 console.log(JSON.stringify(tally,null,1));
}catch(e){fails++;console.error('ERROR',e);}finally{await admin.end();}
console.log(fails?`FAILURES ${fails}`:'ALL PASS');
process.exitCode=fails?1:0;
