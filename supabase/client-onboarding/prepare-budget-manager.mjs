// Local provisioning only. Never prints passwords, connection URIs or SCRAM verifiers.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {parseEnv} from 'node:util';
import {fileURLToPath} from 'node:url';
const __filename=fileURLToPath(import.meta.url), __dirname=path.dirname(__filename);
const assert=(v,m)=>{if(!v)throw Error(m)};
const ids=['hollobiz','cheongmaek'];
function verifier(password,salt=crypto.randomBytes(16)){
 const salted=crypto.pbkdf2Sync(password,salt,4096,32,'sha256');
 const h=(key,label)=>crypto.createHmac('sha256',key).update(label).digest();
 return `SCRAM-SHA-256$4096:${salt.toString('base64')}$${crypto.createHash('sha256').update(h(salted,'Client Key')).digest('base64')}:${h(salted,'Server Key').toString('base64')}`;
}
function render(template,id,password){assert(ids.includes(id),'Unknown tenant');assert(/^[a-f0-9]{64}$/.test(password),'Invalid password format');return template.replaceAll('__CLIENT_ID__',id).replaceAll('__SCRAM_VERIFIER__',verifier(password));}
function main(){
 const id=process.argv[2];assert(ids.includes(id),'Specify hollobiz or cheongmaek');
 assert(typeof parseEnv==='function','Node.js 20.12+ required');
 const root=fs.realpathSync(process.cwd()), envPath=path.join(root,'.env.local');
 assert(fs.realpathSync(execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim())===root,'Run from repository root');
 execFileSync('git',['check-ignore','-q','.env.local']);assert(!execFileSync('git',['ls-files','--','.env.local'],{encoding:'utf8'}).trim(),'Env file tracked');
 assert(fs.lstatSync(envPath).isFile(),'Missing regular env file');const original=fs.readFileSync(envPath,'utf8'),env=parseEnv(original);
 const ref=v=>/^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/.exec(v||'')?.[1];
 const refs=ids.map(x=>ref(env['SUPABASE_URL_'+x.toUpperCase()]));assert(refs.every(Boolean)&&refs[0]!==refs[1]&&ref(env.NEXT_PUBLIC_SUPABASE_URL)===refs[0],'Project mapping mismatch');
 const writerPasswords=ids.map((x,i)=>{const u=new URL(env['SUPABASE_DB_URL_'+x.toUpperCase()]||'');assert(u.username===`${x}_billing_writer.${refs[i]}`&&u.protocol==='postgresql:'&&/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(u.hostname)&&u.port==='5432'&&u.pathname==='/postgres'&&!u.hash&&u.searchParams.get('sslmode')==='verify-full'&&[...u.searchParams.keys()].length===2&&u.searchParams.getAll('sslmode').length===1&&u.searchParams.get('sslrootcert')&&path.isAbsolute(u.searchParams.get('sslrootcert'))&&fs.lstatSync(u.searchParams.get('sslrootcert')).isFile(),'Invalid writer mapping or CA path');return decodeURIComponent(u.password)});
 const keys=ids.map(x=>'SUPABASE_BUDGET_PASSWORD_'+x.toUpperCase());
 const existing=keys.map(k=>Object.hasOwn(env,k));assert(existing.every(Boolean)||existing.every(x=>!x),'Partial budget credentials; stop');
 const passwords=existing[0]?keys.map(k=>env[k]):keys.map(()=>crypto.randomBytes(32).toString('hex'));
 const all=[...writerPasswords,...passwords];assert(all.every(p=>/^[a-f0-9]{64}$/.test(p))&&new Set(all).size===4,'Credentials must be distinct');
 for(const k of ['NEXT_PUBLIC_SUPABASE_URL',...ids.flatMap(x=>['SUPABASE_URL_'+x.toUpperCase(),'SUPABASE_DB_URL_'+x.toUpperCase()]),...keys])assert(process.env[k]===undefined||process.env[k]===env[k],'Conflicting shell environment; stop');
 if(!existing[0]){
  const backup=path.join(os.homedir(),'.config','hollobiz','private-backups');fs.mkdirSync(backup,{recursive:true,mode:0o700});assert(fs.lstatSync(backup).isDirectory(),'Invalid backup directory');fs.chmodSync(backup,0o700);
  fs.writeFileSync(path.join(backup,`env-before-budget-${crypto.randomUUID()}`),original,{mode:0o600,flag:'wx'});
  const temp=path.join(root,'.env.local.budget-'+crypto.randomUUID());
  execFileSync('git',['check-ignore','-q',path.basename(temp)]);
  try{fs.writeFileSync(temp,original+(original.endsWith('\n')?'':'\n')+keys.map((k,i)=>`${k}=${passwords[i]}\n`).join(''),{mode:0o600,flag:'wx'});fs.renameSync(temp,envPath);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
  console.log('PASS: two independent server-only budget credentials added; private backup saved');
 }else{fs.chmodSync(envPath,0o600);console.log('PASS: existing budget credentials retained; no rotation');}
 const template=fs.readFileSync(path.join(__dirname,'billing-v2','02-budget-management.sql'),'utf8');
 execFileSync('pbcopy',[],{input:render(template,id,passwords[ids.indexOf(id)]),stdio:['pipe','ignore','ignore']});
 console.log(`SQL COPIED FOR ${id} ONLY. Check matching project and run once. Share result row only.`);
}
if(process.argv[1] && path.resolve(process.argv[1])===__filename){try{main()}catch{console.error('STOP: budget credential preparation failed. Do not share env or SQL; inspect local configuration.');process.exitCode=1;}}
export {verifier,render};
