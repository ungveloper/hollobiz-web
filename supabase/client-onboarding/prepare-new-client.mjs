// Trusted LOCAL operator only. No keys in CLI arguments, browser, logs or Git.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomBytes,randomUUID,X509Certificate} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {parseEnv} from 'node:util';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {fileURLToPath} from 'node:url';
import {verifier} from './prepare-budget-manager.mjs';
import {checksums} from './generate-install.mjs';
import {validateNewId,newInspectorSuffix} from './complete-new-install.mjs';
const assert=(v,m)=>{if(!v)throw Error(m)};
const projectRef=v=>/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(v||'')?.[1];
const models=['gpt-6.2-astra','gpt-6.2-sol','gpt-6.1-terra','gpt-6-luna'];
const passwordPattern=/^[a-f0-9]{64}$/;
const hostPattern=/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/;
export const names=id=>['SUPABASE_URL_','SUPABASE_PUBLISHABLE_KEY_','SUPABASE_DB_URL_','SUPABASE_BUDGET_PASSWORD_','OPENAI_API_KEY_','OPENAI_MODEL_'].map(x=>x+validateNewId(id).toUpperCase());
function validateCA(certPath){
 assert(typeof certPath==='string'&&path.isAbsolute(certPath)&&fs.lstatSync(certPath).isFile(),'CA must be an absolute regular file');
 const ca=fs.readFileSync(certPath,'utf8'),cert=new X509Certificate(ca);
 assert(cert.ca&&Date.parse(cert.validFrom)<=Date.now()&&Date.parse(cert.validTo)>Date.now(),'Invalid CA certificate');return ca;
}
export function validateConfig(id,env,config,{checkCA=validateCA}={}) {
 validateNewId(id);const keys=names(id),{ref,host,publishableKey,apiKey,model,certPath,writerPassword,managerPassword}=config;
 assert(/^[a-z0-9]{20}$/.test(ref)&&hostPattern.test(host),'Invalid project ref or pooler hostname');
 assert(/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)&&/^sk-[A-Za-z0-9_-]+$/.test(apiKey)&&models.includes(model),'Invalid key format or unsupported model');
 assert(passwordPattern.test(writerPassword)&&passwordPattern.test(managerPassword)&&writerPassword!==managerPassword,'Independent DB passwords required');
 const existingRefs=['NEXT_PUBLIC_SUPABASE_URL',...Object.keys(env).filter(k=>k.startsWith('SUPABASE_URL_')&&k!==keys[0])].map(k=>projectRef(env[k]));
 assert(projectRef(env.NEXT_PUBLIC_SUPABASE_URL)&&projectRef(env.SUPABASE_URL_HOLLOBIZ)===projectRef(env.NEXT_PUBLIC_SUPABASE_URL)&&projectRef(env.SUPABASE_URL_CHEONGMAEK)&&projectRef(env.SUPABASE_URL_CHEONGMAEK)!==projectRef(env.NEXT_PUBLIC_SUPABASE_URL)&&!existingRefs.includes(ref),'Existing project mapping invalid or reused');
 for(const [k,v] of Object.entries(env)){
  if(keys.includes(k))continue;
  if(k.startsWith('SUPABASE_DB_URL_')){let p;try{p=decodeURIComponent(new URL(v).password)}catch{throw Error('Existing DB configuration invalid')};assert(p!==writerPassword&&p!==managerPassword,'DB password reused');}
  if(k.startsWith('SUPABASE_BUDGET_PASSWORD_')||k==='SUPABASE_INSTALL_SYNC_PASSWORD')assert(v!==writerPassword&&v!==managerPassword,'DB password reused');
  if(k.startsWith('OPENAI_API_KEY')||k==='NEXT_PUBLIC_OPENAI_API_KEY')assert(v!==apiKey,'Use a distinct new customer OpenAI key');
  if(k.startsWith('SUPABASE_PUBLISHABLE_KEY_')||k==='NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')assert(v!==publishableKey,'Use matching new project publishable key');
 }
 assert(typeof certPath==='string'&&!/[\r\n\0]/.test(certPath),'Invalid CA path');checkCA(certPath);
 const url=new URL(`postgresql://${id}_billing_writer.${ref}:${writerPassword}@${host}:5432/postgres`);
 url.searchParams.set('sslmode','verify-full');url.searchParams.set('sslrootcert',certPath);
 return Object.fromEntries(keys.map((k,i)=>[k,[`https://${ref}.supabase.co`,publishableKey,url.href,managerPassword,apiKey,model][i]]));
}
export function configFromEnv(id,env){
 const [u,k,d,p,a,m]=names(id).map(k=>env[k]);const ref=projectRef(u);const uri=new URL(d);
 assert(ref&&uri.protocol==='postgresql:'&&uri.username===`${id}_billing_writer.${ref}`&&uri.port==='5432'&&uri.pathname==='/postgres'&&!uri.hash&&[...uri.searchParams.keys()].length===2&&uri.searchParams.getAll('sslmode').length===1&&uri.searchParams.get('sslmode')==='verify-full','Invalid stored DB URL');
 return {ref,host:uri.hostname,publishableKey:k,apiKey:a,model:m,certPath:uri.searchParams.get('sslrootcert'),writerPassword:decodeURIComponent(uri.password),managerPassword:p};
}
export function credentialSql(id,writer,manager){
 validateNewId(id);assert(passwordPattern.test(writer)&&passwordPattern.test(manager)&&writer!==manager,'Invalid credentials');
 const w=id+'_billing_writer',m=id+'_budget_manager',e=id+'_billing_executor',b=id+'_budget_executor',i=id+newInspectorSuffix;
 const roles=[w,m,e,b,i].map(x=>`'${x}'`).join(',');
 return `-- HOLLOBIZ NEW CLIENT LOGIN | ${id} | sensitive SCRAM values; run once, matching project only.
begin isolation level read committed;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
begin
 if to_regnamespace('platform') is not null or to_regclass('app_private.signup_allowlist') is not null
 or (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id='${id}' and schema_version=1 and migration_checksum='${checksums.knowledge}')
 or (select count(*) from pg_roles where rolname in (${roles}) and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))<>5
 or exists(select 1 from pg_auth_members a join pg_roles r on r.oid=a.member where r.rolname in (${roles}))
 or exists(select 1 from ai_billing.requests) or exists(select 1 from ai_billing.monthly_budgets) or exists(select 1 from ai_billing.budget_change_events)
 or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb
 or not has_function_privilege('${w}','ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)','EXECUTE')
 or not has_function_privilege('${m}','ai_billing.set_monthly_budget(text,date,bigint,bigint,uuid)','EXECUTE')
 or has_function_privilege('${w}','ai_billing.set_monthly_budget(text,date,bigint,bigint,uuid)','EXECUTE')
 then raise exception 'STOP: wrong project, not fresh or credentials already enabled'; end if;
end; $$;
alter role ${w} login password '${verifier(writer)}';
alter role ${m} login password '${verifier(manager)}';
commit;
select '${id}' as client_id,'NEW CLIENT LOGIN SQL PASS' as result;
`;
}
function readLocal(){
 assert(typeof parseEnv==='function','Node 20.12+ required');
 const root=fs.realpathSync(process.cwd()),file=path.join(root,'.env.local');
 assert(fs.realpathSync(execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim())===root,'Run from repo root');
 execFileSync('git',['check-ignore','-q','.env.local']);assert(!execFileSync('git',['ls-files','--','.env.local'],{encoding:'utf8'}).trim(),'Env tracked');
 assert(fs.lstatSync(file).isFile(),'Missing regular env file');const original=fs.readFileSync(file,'utf8'),env=parseEnv(original);
 for(const k of Object.keys(env))if(/^(SUPABASE_|OPENAI_|NEXT_PUBLIC_SUPABASE_)/.test(k))assert(process.env[k]===undefined||process.env[k]===env[k],'Conflicting shell environment');
 return {root,file,original,env};
}
function writeLocal(local,values){
 const {root,file,original}=local;
 const backup=path.join(os.homedir(),'.config','hollobiz','private-backups');fs.mkdirSync(backup,{recursive:true,mode:0o700});assert(fs.lstatSync(backup).isDirectory(),'Invalid backup directory');fs.chmodSync(backup,0o700);
 fs.writeFileSync(path.join(backup,`env-before-new-client-${randomUUID()}`),original,{mode:0o600,flag:'wx'});
 const temp=path.join(root,'.env.local.new-client-'+randomUUID());execFileSync('git',['check-ignore','-q',path.basename(temp)]);
 const content=original+(original.endsWith('\n')?'':'\n')+Object.entries(values).map(([k,v])=>`${k}=${v}\n`).join('');
 assert(Object.entries(values).every(([k,v])=>parseEnv(content)[k]===v),'Env roundtrip failed');
 try{fs.writeFileSync(temp,content,{mode:0o600,flag:'wx'});assert(fs.readFileSync(file,'utf8')===original,'Env modified concurrently');fs.renameSync(temp,file);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
}
async function promptConfig(id){
 assert(process.stdin.isTTY&&process.stdout.isTTY,'Interactive local terminal required');let muted=false;
 const output=new Writable({write(chunk,encoding,cb){if(!muted)process.stdout.write(chunk,encoding);cb();}});
 const rl=createInterface({input:process.stdin,output,terminal:true});
 const ask=async(label,hidden=false)=>{muted=hidden;if(hidden)process.stdout.write(label);try{return (await rl.question(hidden?'':label)).trim()}finally{muted=false;if(hidden)process.stdout.write('\n');}};
 try{
  console.log(`NEW CLIENT: ${id}. Use only the matching newly created Supabase project.`);
  const ref=await ask('Supabase project ref: '),host=await ask('Session pooler hostname (port 5432): '),certPath=await ask('Absolute Supabase CA certificate path: '),publishableKey=await ask('Supabase publishable key (hidden): ',true),model=await ask('OpenAI model: '),apiKey=await ask('Dedicated OpenAI API key (hidden): ',true);
  const confirm=await ask(`Type ${id} to confirm local credential creation: `);assert(confirm===id,'Canceled');return {ref,host,certPath,publishableKey,model,apiKey,writerPassword:randomBytes(32).toString('hex'),managerPassword:randomBytes(32).toString('hex')};
 }finally{rl.close();}
}
async function main(){
 const [id,mode,...extra]=process.argv.slice(2);validateNewId(id);assert(!extra.length&&(!mode||mode==='--copy-existing'),'Usage: prepare-new-client.mjs CLIENT_ID [--copy-existing]');
 const local=readLocal(),keys=names(id),present=keys.filter(k=>Object.hasOwn(local.env,k));
 for(const k of keys)assert(process.env[k]===undefined||process.env[k]===local.env[k],'Conflicting shell environment');
 assert(mode?present.length===keys.length:present.length===0,'Existing or partial configuration: stop; use --copy-existing only after checking DB state');
 const cfg=mode?configFromEnv(id,local.env):await promptConfig(id),values=validateConfig(id,local.env,cfg);
 if(!mode)writeLocal(local,values);
 else assert(Object.entries(values).every(([k,v])=>local.env[k]===v),'Stored config mismatch');
 execFileSync('pbcopy',[],{input:credentialSql(id,cfg.writerPassword,cfg.managerPassword),stdio:['pipe','ignore','ignore']});
 console.log('PASS: private configuration '+(mode?'retained':'saved')+'; credential SQL copied. Run ONLY after fresh installation SQL PASS in matching project. Never rerun after login SQL PASS. No activation.');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(()=>{console.error('STOP: local new-client credential preparation failed. Do not share secrets. No automatic retry.');process.exitCode=1;});
