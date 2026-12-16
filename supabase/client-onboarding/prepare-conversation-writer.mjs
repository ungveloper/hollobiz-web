// Local-only. Never prints secrets, URIs or rendered SQL. Reuse existing secret on recovery.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {parseEnv} from 'node:util';
import {fileURLToPath} from 'node:url';
import {verifier} from './prepare-budget-manager.mjs';
const self=fileURLToPath(import.meta.url);
const assert=(ok,message)=>{if(!ok)throw Error(message)};
const validId=id=>typeof id==='string'&&/^[a-z][a-z0-9_]{0,45}$/.test(id)&&id===id.trim()&&!id.startsWith('pg_');
const secret=/^[a-f0-9]{64}$/;
const ref=v=>/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(v||'')?.[1];
export function renderWriterSQL(template,id,password){
 assert(validId(id)&&secret.test(password),'Invalid conversation writer configuration');
 assert(template.includes('__CLIENT_ID__')&&template.includes('__SCRAM_VERIFIER__'),'Unexpected SQL template');
 return template.replaceAll('__CLIENT_ID__',id).replaceAll('__SCRAM_VERIFIER__',verifier(password));
}
export function validateWriterEnv(env,id,password){
 assert(validId(id)&&secret.test(password),'Invalid conversation writer configuration');
 const suffix=id.toUpperCase(),key='SUPABASE_CONVERSATION_PASSWORD_'+suffix;
 const project=ref(env['SUPABASE_URL_'+suffix]),root=ref(env.SUPABASE_URL_HOLLOBIZ),other=ref(env.SUPABASE_URL_CHEONGMAEK);
 assert(project&&root&&other&&root!==other&&ref(env.NEXT_PUBLIC_SUPABASE_URL)===root,'Invalid project mapping');
 const u=new URL(env['SUPABASE_DB_URL_'+suffix]||''),ca=u.searchParams.get('sslrootcert');
 assert(u.protocol==='postgresql:'&&/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(u.hostname)&&u.port==='5432'&&u.pathname==='/postgres'&&!u.hash&&u.username===`${id}_billing_writer.${project}`&&secret.test(decodeURIComponent(u.password))&&[...u.searchParams.keys()].length===2&&u.searchParams.getAll('sslmode').length===1&&u.searchParams.get('sslmode')==='verify-full'&&ca&&path.isAbsolute(ca)&&!/[\r\n\0]/.test(ca)&&fs.lstatSync(ca).isFile(),'Invalid writer mapping');
 const cert=new crypto.X509Certificate(fs.readFileSync(ca));assert(cert.ca&&Date.parse(cert.validFrom)<=Date.now()&&Date.parse(cert.validTo)>Date.now(),'Invalid CA');
 for(const [name,value] of Object.entries(env)){
  if(!value||name===key)continue;
  if(name.startsWith('SUPABASE_URL_')&&name!=='SUPABASE_URL_'+suffix)assert(ref(value)!==project,'Project reused');
  if(name.startsWith('SUPABASE_DB_URL_'))assert(decodeURIComponent(new URL(value).password)!==password,'Password reused');
  if(name.startsWith('SUPABASE_BUDGET_PASSWORD_')||name.startsWith('SUPABASE_CONVERSATION_PASSWORD_')||name.startsWith('SUPABASE_KNOWLEDGE_PASSWORD_')||name==='SUPABASE_INSTALL_SYNC_PASSWORD')assert(value!==password,'Password reused');
  if(name.startsWith('NEXT_PUBLIC_'))assert(!value.includes(password),'Public secret');
 }
 return key;
}
function main(){
 const id=process.argv[2];assert(validId(id),'Invalid tenant');
 const root=fs.realpathSync(process.cwd()),file=path.join(root,'.env.local');
 assert(fs.realpathSync(execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim())===root,'Run from repo root');
 execFileSync('git',['check-ignore','-q','.env.local']);assert(!execFileSync('git',['ls-files','--','.env.local'],{encoding:'utf8'}).trim(),'Tracked env');
 assert(fs.lstatSync(file).isFile(),'Missing regular env');
 const original=fs.readFileSync(file,'utf8'),env=parseEnv(original),key='SUPABASE_CONVERSATION_PASSWORD_'+id.toUpperCase();
 const existing=Object.hasOwn(env,key);const password=existing?env[key]:crypto.randomBytes(32).toString('hex');
 validateWriterEnv(env,id,password);
 for(const [name,value] of Object.entries(process.env))if(name.startsWith('SUPABASE_')||name.startsWith('NEXT_PUBLIC_SUPABASE_'))assert(value===env[name],'Conflicting shell environment');
 const sql=renderWriterSQL(fs.readFileSync(new URL('./knowledge-v1/06-conversation-writer-login.sql',import.meta.url),'utf8'),id,password);
 if(!existing){
  const dir=path.join(os.homedir(),'.config','hollobiz','private-backups');fs.mkdirSync(dir,{recursive:true,mode:0o700});assert(fs.lstatSync(dir).isDirectory(),'Invalid backup directory');fs.chmodSync(dir,0o700);
  fs.writeFileSync(path.join(dir,'env-before-conversation-'+crypto.randomUUID()),original,{mode:0o600,flag:'wx'});
  const tmp=path.join(root,'.env.local.conversation-'+crypto.randomUUID());execFileSync('git',['check-ignore','-q',path.basename(tmp)]);
  try{fs.writeFileSync(tmp,original+(original.endsWith('\n')?'':'\n')+key+'='+password+'\n',{mode:0o600,flag:'wx'});assert(fs.readFileSync(file,'utf8')===original,'Env changed concurrently');fs.renameSync(tmp,file);}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
  console.log('PASS: independent server-only conversation writer credential added; private backup saved');
 }else{fs.chmodSync(file,0o600);console.log('PASS: existing conversation writer credential retained; no rotation');}
 execFileSync('pbcopy',[],{input:sql,stdio:['pipe','ignore','ignore']});
 console.log(`CONVERSATION WRITER SQL COPIED FOR ${id} ONLY. Run once in matching project. Share result row only.`);
}
if(process.argv[1]&&path.resolve(process.argv[1])===self){try{main()}catch{console.error('STOP: conversation writer preparation failed; do not share env or SQL.');process.exitCode=1;}}
