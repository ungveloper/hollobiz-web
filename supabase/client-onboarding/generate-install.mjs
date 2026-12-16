import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { completeNewInstall } from './complete-new-install.mjs';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const platform = read('../platform-v1/01-platform.sql');
const knowledge = read('./knowledge-v1/01-knowledge.sql');
const billing = read('./billing-v2/01-bootstrap.sql');
const digest = x => createHash('sha256').update(x, 'utf8').digest('hex');
export const checksums = Object.freeze({knowledge: digest(knowledge), billing: digest(billing)});
const existing = Object.freeze({hollobiz: {cost: 542000, pending: 2}, cheongmaek: {cost: 4140000, pending: 0}});
const begin = `begin isolation level read committed;\nset local lock_timeout='5s';\nset local statement_timeout='60s';\nset local search_path=pg_catalog,pg_temp;\n`;
const end = 'commit;\n';
const marker = (source, id) => source.replaceAll('__CLIENT_ID__', id).replaceAll('__KNOWLEDGE_HASH__', checksums.knowledge);
const block = source => `do $$\nbegin\n${source}\nend; $$;\n`;
const guard = (condition, label) => ` if ${condition} then raise exception 'STOP: ${label}'; end if;`;
function validId(id) {
  // 46 + 17-byte _billing_executor suffix fits PostgreSQL's 63-byte identifier limit.
  if (typeof id !== 'string' || !/^[a-z][a-z0-9_]{0,45}$/.test(id) || id !== id.trim() || id.startsWith('pg_')) throw Error('Invalid client ID: 1-46 ASCII lowercase letters/digits/underscore; first a letter; no pg_ prefix.');
  return id;
}
function newId(id) { validId(id); if (Object.hasOwn(existing,id)) throw Error('Existing client: use existing mode, never new/register.'); return id; }
function displayName(name) {
 if (typeof name !== 'string' || name !== name.trim() || !name || [...name].length>120 || /[\p{Cc}\p{Cs}]/u.test(name)) throw Error('Invalid display name (1-120 characters, no control characters or surrounding whitespace).');
 return `convert_from(decode('${Buffer.from(name,'utf8').toString('hex')}','hex'),'UTF8')`;
}
const privateSchemas = ['platform','ai_knowledge'];
function privateAcl(schema, n, id) {
 if (!privateSchemas.includes(schema)) throw Error('Invalid internal schema');
 // No runtime application role has knowledge/platform access yet. No permissive RLS policy.
 return `do $$\ndeclare t record; r record;\nbegin
 for t in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='${schema}' and c.relkind='r' loop
  execute format('alter table %I.%I enable row level security','${schema}',t.relname);
 end loop;
 execute 'revoke all on all tables in schema ${schema} from public, anon, authenticated, service_role';
 execute 'revoke all on all functions in schema ${schema} from public, anon, authenticated, service_role';
 execute 'revoke all on schema ${schema} from public, anon, authenticated, service_role';
 if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='${schema}' and c.relkind='r' and c.relrowsecurity)<>${n}
 or exists(select 1 from pg_policies where schemaname='${schema}') then raise exception 'STOP: incomplete private schema or unexpected policy'; end if;
 for r in select oid,rolname from pg_roles where rolname in ('anon','authenticated','service_role','${id}_billing_writer','${id}_billing_executor') loop
  if has_schema_privilege(r.oid,'${schema}','USAGE,CREATE') or exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='${schema}' and c.relkind='r' and (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='${schema}' and has_function_privilege(r.oid,p.oid,'EXECUTE')) then raise exception 'STOP: unexpected access to private schema'; end if;
 end loop;
end; $$;\n`;
}
function existingGuard(id) {
 const e=existing[id];
 return block([
 guard(`to_regnamespace('ai_knowledge') is not null${id==='hollobiz'?" or to_regnamespace('platform') is not null":" or to_regnamespace('platform') is not null"}`, 'schema already exists or wrong project; do not rerun'),
 guard(`to_regclass('ai_billing.requests') is null or to_regclass('ai_billing.monthly_budgets') is null or to_regprocedure('ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)') is null or to_regprocedure('ai_billing.finalize_request(uuid,text,text,text,text,text,text,bigint,bigint,bigint,bigint,text,jsonb,text)') is null`, 'prior billing installation missing'),
 guard(`(select count(*) from pg_roles where rolname ~ '_billing_writer$')<>1 or not exists(select 1 from pg_roles where rolname='${id}_billing_writer' and rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or not exists(select 1 from pg_roles where rolname='${id}_billing_executor' and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))`, 'wrong billing roles/project'),
 guard(`(select count(*) from pg_class where oid in ('ai_billing.requests'::regclass,'ai_billing.monthly_budgets'::regclass) and relrowsecurity)<>2 or (select count(*) from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid in ('ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)'::regprocedure,'ai_billing.finalize_request(uuid,text,text,text,text,text,text,bigint,bigint,bigint,bigint,text,jsonb,text)'::regprocedure) and p.prosecdef and r.rolname='${id}_billing_executor')<>2 or has_any_column_privilege('${id}_billing_writer','ai_billing.requests','INSERT,UPDATE,REFERENCES') or has_table_privilege('${id}_billing_writer','ai_billing.requests','INSERT,UPDATE,DELETE,TRUNCATE')`, '03F-2 permission baseline mismatch'),
 ...(id==='hollobiz'?[guard("to_regclass('auth.users') is null or to_regclass('app_private.signup_allowlist') is null or to_regclass('public.admin_assistant_preferences') is null or to_regprocedure('public.check_current_signup_session()') is null", 'central Auth baseline missing')]:[]),
 ` perform pg_advisory_xact_lock(hashtextextended('ai_billing:budget:v1:${id}',0));\n lock table ai_billing.requests, ai_billing.monthly_budgets in share mode;`,
 guard(`exists(select 1 from ai_billing.requests where client_id<>'${id}') or (select count(*) from ai_billing.requests)<>4 or (select count(*) from ai_billing.requests where cost_status='pending')<>${e.pending} or (select count(*) from ai_billing.requests where cost_status='estimated')<>${4-e.pending} or (select coalesce(sum(estimated_nano_usd) filter(where cost_status='estimated'),0) from ai_billing.requests)<>${e.cost} or exists(select 1 from ai_billing.requests where cost_status<>'estimated' and reserved_nano_usd is not null) or exists(select 1 from ai_billing.monthly_budgets)`, 'existing billing baseline changed; do not overwrite data')
 ].join('\n'));
}
function seedExisting() {
 return `insert into platform.clients(id,display_name,status) values ('hollobiz',${displayName('홀로기업')},'provisioning'),('cheongmaek',${displayName('청맥병원')},'provisioning');\ninsert into platform.client_schema_installations(client_id,component,schema_version,state,checksum) values\n ('hollobiz','billing',2,'pending',null),('cheongmaek','billing',2,'pending',null),('hollobiz','knowledge',1,'applied','${checksums.knowledge}'),('cheongmaek','knowledge',1,'prepared','${checksums.knowledge}');\n`;
}
function knowledgeChecks(id) {
 return block(guard(`(select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id='${id}' and schema_version=1 and migration_checksum='${checksums.knowledge}')`, 'tenant identity mismatch')+`\n if exists(select 1 from ai_knowledge.conversations) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.change_requests) then raise exception 'STOP: unexpected initial content'; end if;`);
}
const header = (mode,id) => `-- HOLLOBIZ STEP 04-02A | ${mode} | ${id}\n-- Run ENTIRE batch in matching Supabase SQL Editor. Do not rerun after PASS.\n-- Stop app instances first. No real AI calls, no passwords, no existing ledger writes.\n`;
export function generateExisting(id) {
 validId(id); if (!Object.hasOwn(existing,id)) throw Error('Existing mode is only for hollobiz / cheongmaek.');
 const central=id==='hollobiz';
 return header('EXISTING',id)+begin+existingGuard(id)+(central?platform+'\n'+seedExisting()+privateAcl('platform',10,id):'')+marker(knowledge,id)+'\n'+privateAcl('ai_knowledge',15,id)+knowledgeChecks(id)+
 (central?block(guard("(select count(*) from platform.clients)<>2 or (select count(*) from platform.client_schema_installations)<>4 or exists(select 1 from platform.client_connections) or exists(select 1 from platform.platform_admins) or exists(select 1 from platform.client_memberships)",'central registry bootstrap mismatch')):'')+
 end+`select '${id}' as client_id,'STEP 04-02A SQL PASS' as result,${central?'10':'0'} as platform_tables,15 as knowledge_tables,count(*) as request_count,count(*) filter(where cost_status='pending') as pending_count,coalesce(sum(estimated_nano_usd) filter(where cost_status='estimated'),0) as known_nano_usd from ai_billing.requests where client_id='${id}';\n`;
}
export function generateNew(id) {
 newId(id);
 const pre=block(guard("to_regnamespace('platform') is not null or to_regnamespace('ai_knowledge') is not null or to_regnamespace('ai_billing') is not null or to_regclass('app_private.signup_allowlist') is not null or to_regclass('public.admin_assistant_preferences') is not null or exists(select 1 from pg_roles where rolname ~ '_(billing_writer|billing_executor)$')",'not a fresh customer project; do not overwrite'));
 const base=header('NEW',id)+begin+pre+marker(billing,id)+'\n'+marker(knowledge,id)+'\n'+privateAcl('ai_knowledge',15,id)+knowledgeChecks(id)+block(guard('exists(select 1 from ai_billing.requests) or exists(select 1 from ai_billing.monthly_budgets)','unexpected billing seed rows'))+end+`select '${id}' as client_id,'STEP 04-02A NEW SQL PASS' as result,2 as billing_tables,15 as knowledge_tables,0 as request_count,'NOLOGIN' as writer_state;\n`;
 return completeNewInstall(base,id,checksums.knowledge);
}
export function generateRegistration(id,name) {
 newId(id); const label=displayName(name);
 return `-- CENTRAL hollobiz-web ONLY. Trusted SQL Editor; draft registration, NOT activation.\n`+begin+block(guard("to_regclass('platform.clients') is null or to_regclass('platform.client_schema_installations') is null or to_regclass('app_private.signup_allowlist') is null",'central registry missing'))+
 `insert into platform.clients(id,display_name,status) values('${id}',${label},'draft');\ninsert into platform.client_schema_installations(client_id,component,schema_version,state,checksum) values('${id}','billing',2,'prepared','${checksums.billing}'),('${id}','knowledge',1,'prepared','${checksums.knowledge}');\ninsert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id) values(null,'${id}','client.draft_created','client','${id}','success',gen_random_uuid());\n`+end+`select '${id}' as client_id,'DRAFT ONLY' as result;\n`;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
 try {
  const [mode,id,name,...extra]=process.argv.slice(2);
  if(extra.length || (mode!=='register' && name!==undefined)) throw Error('Unexpected arguments');
  const result= mode==='existing'?generateExisting(id):mode==='new'?generateNew(id):mode==='register'?generateRegistration(id,name):null;
  if(result===null) throw Error('Usage: generate-install.mjs existing hollobiz|cheongmaek | new CLIENT_ID | register CLIENT_ID DISPLAY_NAME');
  process.stdout.write(result);
 } catch(e) { console.error('STOP: '+e.message); process.exitCode=1; }
}
