import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { generateExisting as existing, generateNew as fresh, generateRegistration as register, checksums } from './generate-install.mjs';
const h=existing('hollobiz'), c=existing('cheongmaek'), n=fresh('sample_client'), r=register('sample_client','새 고객사');
const count=(s,re)=>[...s.matchAll(re)].length;
test('central + knowledge table count',()=>{assert.equal(count(h,/^create table platform\./gm),10);assert.equal(count(h,/^create table ai_knowledge\./gm),15)});
test('cheongmaek only knowledge schema',()=>{assert.equal(count(c,/^create table ai_knowledge\./gm),15);assert.doesNotMatch(c,/^create (schema|table) platform\b/gm)});
test('fresh billing, budget and knowledge',()=>{assert.equal(count(n,/^create table ai_billing\./gm),3);assert.equal(count(n,/^create table ai_knowledge\./gm),15);assert.doesNotMatch(n,/^create (schema|table) platform\b/gm)});
test('existing billing tables and functions not recreated or changed by DDL',()=>{for(const s of [h,c])assert.doesNotMatch(s,/^\s*(create|alter|drop) (table|schema|function) ai_billing\b/gmi)});
test('existing data not written',()=>{for(const s of [h,c])assert.doesNotMatch(s,/\b(?:insert into|update|delete from|truncate) ai_billing\./i)});
test('existing guards correct baselines',()=>{assert.match(h,/<>542000/);assert.match(c,/<>4140000/);assert.match(h,/cost_status='pending'\)<>2/);assert.match(c,/cost_status='pending'\)<>0/)});
test('central auth preserved and checked',()=>{assert.match(h,/to_regclass\('auth.users'\)/);assert.match(h,/to_regprocedure\('public.check_current_signup_session\(\)'\)/);assert.doesNotMatch(h,/^\s*(create|alter|drop) (table|schema|function) (auth|app_private|public)\b/gmi)});
test('no existing ids accepted in new or registration',()=>{for(const id of ['hollobiz','cheongmaek']){assert.throws(()=>fresh(id));assert.throws(()=>register(id,'name'))}});
test('invalid ID and SQL injection rejected',()=>{for(const id of ['', 'a-b','A','1a','a;drop','x\'','x\n','pg_test','가','a'.repeat(47),' a','a ']){assert.throws(()=>fresh(id));assert.throws(()=>register(id,'name'))}});
test('identifier max 63 bytes',()=>{const id='a'.repeat(46);assert.equal((id+'_billing_executor').length,63);assert.match(fresh(id),new RegExp(id))});
test('registration name safely encoded',()=>{const name="고객'; DROP SCHEMA platform; --";const x=register('safename',name);assert.ok(!x.includes(name));assert.ok(x.includes(Buffer.from(name).toString('hex')));assert.match(x,/'draft'/);assert.doesNotMatch(x,/insert into platform\.client_connections/i)});
test('registration rejects invalid names',()=>{for(const name of ['', ' a','a ','a\u0000','a\n','a'.repeat(121)])assert.throws(()=>register('abc',name))});
test('checksums match templates',()=>{for(const [key,path] of [['knowledge','./knowledge-v1/01-knowledge.sql'],['billing','./billing-v2/01-bootstrap.sql']])assert.equal(checksums[key],createHash('sha256').update(readFileSync(new URL(path,import.meta.url))).digest('hex'));assert.ok(h.includes(checksums.knowledge));assert.ok(r.includes(checksums.billing))});
test('no unresolved placeholders and single top-level transaction',()=>{for(const s of [h,c,n,r]){assert.doesNotMatch(s,/__CLIENT_ID__|__KNOWLEDGE_HASH__|REPLACE_CLIENT_ID/);assert.equal(count(s,/^begin isolation level read committed;/gm),1);assert.equal(count(s,/^commit;/gm),1)}});
test('private schemas use default-deny RLS/ACL',()=>{for(const s of [h,c,n]){assert.match(s,/alter table %I\.%I enable row level security/);assert.match(s,/revoke all on all tables in schema ai_knowledge from public, anon, authenticated, service_role/);assert.match(s,/has_any_column_privilege\(r.oid,c.oid/);assert.match(s,/has_function_privilege\(r.oid,p.oid/);if(s!==n)assert.doesNotMatch(s,/create policy[^\n]* on ai_knowledge\./i);else assert.equal(count(s,/create policy[^\n]* on ai_knowledge\./gi),68)}assert.match(h,/revoke all on all tables in schema platform/)});
test('all knowledge tables fixed to exact tenant',()=>{for(const [s,id] of [[h,'hollobiz'],[c,'cheongmaek'],[n,'sample_client']])assert.equal(count(s,new RegExp(`check\\(client_id='${id}'\\)`,'g'))>=15,true)});
test('revision pointers and tenant composite FKs present',()=>{for(const key of ['categories_revision_fk','attributes_revision_fk','knowledge_revision_fk','relations_revision_fk'])assert.match(n,new RegExp(key));assert.match(n,/foreign key\(client_id,conversation_id,source_message_id\)/);assert.match(n,/message_billing_tenant/);assert.match(h,/shared_entries_revision_fk/)});
test('fresh roles NOLOGIN and executor owns functions',()=>{assert.equal(count(n,/create role %I nologin nosuperuser/g),18);assert.match(n,/alter function %s owner to %I/);assert.equal(count(n,/security definer set search_path=pg_catalog,pg_temp/g),36);assert.match(n,/alter function ai_knowledge\.check_learning_pending_v1\(text,uuid\) owner to sample_client_match_exec;/);assert.match(n,/alter function ai_knowledge\.record_learning_draft_v4\(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb\) owner to sample_client_conv_exec;/);assert.match(n,/revoke all on function ai_knowledge\.check_learning_pending_v1\(text,uuid\) from public,anon,authenticated,service_role,supabase_auth_admin;/);assert.match(n,/revoke all on function ai_knowledge\.record_learning_draft_v4\(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb\) from public,anon,authenticated,service_role,supabase_auth_admin;/);assert.match(n,/grant execute on function ai_knowledge\.check_learning_pending_v1\(text,uuid\) to sample_client_conv_exec;/);assert.match(n,/revoke create on schema ai_billing/);assert.match(n,/has_any_column_privilege\(w,'ai_billing.requests','INSERT,UPDATE,REFERENCES'\)/)});
test('fresh guards and transactional synthetic rollback',()=>{assert.match(n,/not a fresh customer project/);assert.match(n,/intentional test rollback/);assert.match(n,/exception when sqlstate 'P0312'/);assert.match(n,/unexpected billing seed rows/);assert.match(n,/BUDGET_UNCONFIGURED/);assert.match(n,/BUDGET_EXCEEDED/)});
test('new installs never activate customers or provision credentials',()=>{assert.match(h,/'provisioning'/);assert.match(r,/'DRAFT ONLY'/);assert.doesNotMatch(n,/alter role[^;]*login\b/i);assert.doesNotMatch(r,/insert into platform\.platform_admins/i);assert.doesNotMatch(h,/insert into platform\.client_connections/i)});

test('fresh catalog boundary uses only approved metadata',()=>{assert.match(n,/create function ai_knowledge.read_learning_catalog_v1/);assert.match(n,/exception when sqlstate 'P05C1'/);assert.match(n,/grant execute on function ai_knowledge.read_learning_catalog_v1\(text,text\) to sample_client_knowledge_read/);assert.doesNotMatch(n,/alter role[^;]*login\b|SCRAM-SHA-256/i);});

test('fresh draft boundary stages proposals without approval',()=>{assert.match(n,/create function ai_knowledge.record_learning_draft_v1/);assert.match(n,/exception when sqlstate 'P05C2'/);assert.match(n,/learning_draft_billing_once_idx/);assert.match(n,/learning_structure_v1/);assert.doesNotMatch(n,/alter role[^;]*login\b|SCRAM-SHA-256/i);});

test('fresh access suggestions split private draft items and disable v1 writer',()=>{assert.match(n,/create function ai_knowledge.record_learning_draft_v2/);assert.match(n,/learning_fact_v2/);assert.match(n,/revoke execute on function ai_knowledge.record_learning_draft_v1[^;]+from sample_client_conv_write/);assert.match(n,/exception when sqlstate 'P05D0'/);assert.doesNotMatch(n,/alter role[^;]*login\b|SCRAM-SHA-256/i);});

test('fresh comparison stages only current snapshot, revokes v2 writer',()=>{assert.match(n,/create function ai_knowledge.record_learning_draft_v3/);assert.match(n,/STALE_COMPARISON/);assert.match(n,/learning_fact_v3/);assert.match(n,/revoke execute on function ai_knowledge.record_learning_draft_v2[^;]+from sample_client_conv_write/);assert.match(n,/exception when sqlstate 'P05E2'/);});

test('fresh identity lookup is indexed and private',()=>{assert.match(n,/create index learning_identity_revision_idx/);assert.match(n,/create index learning_identity_draft_idx/);assert.match(n,/create function ai_knowledge.find_learning_identity_v1/);assert.match(n,/grant execute on function ai_knowledge.find_learning_identity_v1\(text,text\) to sample_client_conv_exec/);assert.match(n,/exception when sqlstate 'P05E3'/);assert.match(n,/unsupported_pending/);});

test('fresh lexical candidate search is bounded and role scoped',()=>{assert.match(n,/create index learning_search_gin_idx/);assert.match(n,/create index learning_search_oversize_idx/);assert.match(n,/create function ai_knowledge.search_learning_candidates_v1/);assert.match(n,/grant execute on function ai_knowledge.search_learning_candidates_v1\(text,text,text,integer\) to sample_client_knowledge_read/);assert.match(n,/candidate_only/);assert.match(n,/unsupported_documents/);assert.match(n,/exception when sqlstate 'P05B3'/);});

test('fresh pending staging uses v4, serializes and keeps v3 private',()=>{assert.match(n,/create function ai_knowledge.record_learning_draft_v4/);assert.match(n,/create function ai_knowledge.check_learning_pending_v1/);assert.match(n,/learning_pending_targets_idx/);assert.match(n,/ai_knowledge:learning-mutation:v1:/);assert.match(n,/revoke execute on function ai_knowledge.record_learning_draft_v3[^;]+from sample_client_conv_write/);assert.match(n,/grant execute on function ai_knowledge.record_learning_draft_v4[^;]+to sample_client_conv_write/);assert.match(n,/exception when sqlstate 'P05C1'/);assert.match(n,/exception when sqlstate 'P05C3'/);assert.match(n,/PENDING_REVIEW_REQUIRED/);});

test('fresh scope hints preserve v4 and replace only the existing private guard',()=>{assert.equal(count(n,/^create or replace function ai_knowledge\.check_learning_pending_v1\(/gm),2);assert.match(n,/create function ai_knowledge\.learning_scope_keys_v1\(p_snapshot jsonb\) returns text\[\]/);assert.match(n,/language plpgsql immutable strict security invoker set search_path=pg_catalog,pg_temp/);assert.match(n,/alter function ai_knowledge\.learning_scope_keys_v1\(jsonb\) owner to sample_client_match_exec/);assert.match(n,/grant execute on function ai_knowledge\.learning_scope_keys_v1\(jsonb\) to sample_client_conv_exec/);assert.match(n,/revoke all on function ai_knowledge\.learning_scope_keys_v1\(jsonb\) from public,anon,authenticated,service_role,supabase_auth_admin/);assert.match(n,/learning_pending_scope_idx/);assert.match(n,/learning_pending_scope_unknown_idx/);assert.match(n,/exception when sqlstate 'P05C4'/);assert.match(n,/exception when sqlstate 'P05C5'/);assert.equal(count(n,/^create function ai_knowledge\.record_learning_draft_v4\(/gm),1);});

test('fresh review staging is private and insert only, v5 revokes v4',()=>{assert.match(n,/create function ai_knowledge\.record_learning_draft_v5/);assert.equal(count(n,/^create policy learning_review_insert on ai_knowledge\./gm),2);assert.match(n,/create policy learning_review_insert on ai_knowledge\.change_requests for insert to sample_client_conv_exec/);assert.match(n,/create policy learning_review_insert on ai_knowledge\.change_items for insert to sample_client_conv_exec/);assert.match(n,/alter function ai_knowledge\.record_learning_draft_v5[^;]+owner to sample_client_conv_exec/);assert.match(n,/revoke all on function ai_knowledge\.record_learning_draft_v5[^;]+from public,anon,authenticated,service_role,supabase_auth_admin/);assert.match(n,/revoke execute on function ai_knowledge\.record_learning_draft_v4[^;]+from sample_client_conv_write/);assert.match(n,/grant execute on function ai_knowledge\.record_learning_draft_v5[^;]+to sample_client_conv_write/);assert.match(n,/return 'REVIEW_REQUIRED'/);assert.match(n,/exception when sqlstate 'P05B6'/);assert.match(n,/exception when sqlstate 'P05B7'/);assert.match(n,/exception when sqlstate 'P05B8'/);});

test('fresh context hints validate literal facts and keep v5 private review',()=>{assert.equal(count(n,/^create or replace function ai_knowledge\.record_learning_draft_v3\(/gm),2);assert.match(n,/fact_context \?& array\['subject','condition','value','unit'\]/);assert.match(n,/strpos\(fact_text collate "C",context_part collate "C"\)=0/);assert.match(n,/Explicit model uncertainty/);assert.match(n,/exception when sqlstate 'P05F1'/);assert.match(n,/exception when sqlstate 'P05F2'/);assert.equal(count(n,/^create function ai_knowledge\.record_learning_draft_v5\(/gm),1);});

test('fresh answer candidate hydration is private, bounded, and separate from learning',()=>{assert.match(n,/create function ai_knowledge\.read_answer_candidates_v1\(p_client_id text,p_role text,p_ids uuid\[\]\)/);assert.match(n,/cardinality\(p_ids\) between 1 and 10/);assert.match(n,/k\.id=any\(p_ids\)/);assert.match(n,/grant execute on function ai_knowledge\.read_answer_candidates_v1\(text,text,uuid\[\]\) to sample_client_knowledge_read/);assert.match(n,/exception when sqlstate 'P05F3'/);assert.doesNotMatch(h,/create function ai_knowledge\.read_answer_candidates_v1/);assert.doesNotMatch(c,/create function ai_knowledge\.read_answer_candidates_v1/);});

test('fresh paged learning writer independently revalidates 199 complete entries without changing v5 grants',()=>{
 assert.equal(count(n,/^create or replace function ai_knowledge\.record_learning_draft_v3\(/gm),2);
 assert.match(n,/if jsonb_array_length\(p_entries\)>199 then/);
 assert.match(n,/jsonb_array_length\(comparison->hint_key\)>199/);
 assert.match(n,/with p1 as materialized/);assert.match(n,/p4 as materialized/);
 assert.match(n,/all_pages as \(select \* from p1 union all select \* from p2 union all select \* from p3 union all select \* from p4\)/);
 assert.match(n,/if jsonb_array_length\(actual_entries\)>199/);
 assert.match(n,/octet_length\('\{"entryId":'/);
 assert.match(n,/exception when sqlstate 'P05F8'/);
 assert.equal(count(n,/^create function ai_knowledge\.record_learning_draft_v5\(/gm),1);
 assert.equal(count(n,/^grant execute on function ai_knowledge\.record_learning_draft_v5[^;]+to sample_client_conv_write/gm),1);
 assert.doesNotMatch(h,/with p1 as materialized/);assert.doesNotMatch(c,/with p1 as materialized/);
});

test('fresh overflow review is a source-message marker, never a learning draft',()=>{
 assert.equal(count(n,/^create or replace function ai_knowledge\.record_completed_turn_v1\(/gm),1);
 assert.equal(count(n,/^create function ai_knowledge\.record_completed_turn_v1\(/gm),1);
 assert.equal(count(n,/^grant execute on function ai_knowledge\.record_completed_turn_v1[^;]+to sample_client_conv_write/gm),1);
 assert.match(n,/alter table ai_knowledge\.conversation_messages drop constraint conversation_message_intent_check;/);
 assert.match(n,/intent in \('general','question','learning','mixed','uncertain','unclassified','review_overflow'\)/);
 assert.match(n,/p_intent not in \('general','question','learning','mixed','uncertain','unclassified','review_overflow'\)/);
 assert.match(n,/STOP: review marker accepted as draft source/);
 assert.match(n,/result_code:=ai_knowledge\.record_completed_turn_v1\(c,actor,cv,u,msg,input_text,output_text,'unclassified',bill\);\n\s*if result_code is distinct from 'SAVED'/);
 assert.match(n,/STOP: legacy conversation readback/);
 assert.match(n,/STOP: legacy fixture rollback incomplete/);
 assert.match(n,/exception when sqlstate 'P05FA'/);
 assert.equal(count(n,/^create function ai_knowledge\.record_learning_draft_v5\(/gm),1);
 assert.doesNotMatch(h,/review_overflow/);assert.doesNotMatch(c,/review_overflow/);
});

test('fresh review queue is metadata only, private and keyset bounded',()=>{
 assert.match(n,/create function ai_knowledge\.read_review_queue_v1\(/);
 assert.match(n,/alter function ai_knowledge\.read_review_queue_v1[^;]+owner to sample_client_review_exec/);
 assert.match(n,/grant execute on function ai_knowledge\.read_review_queue_v1[^;]+to sample_client_conv_write/);
 assert.match(n,/revoke all on function ai_knowledge\.read_review_queue_v1[^;]+from public,anon,authenticated,service_role,supabase_auth_admin/);
 assert.equal(count(n,/create policy review_queue_metadata_read on ai_knowledge\./g),2);
 assert.match(n,/create index review_queue_requests_idx/);assert.match(n,/create index review_queue_overflow_idx/);
 assert.match(n,/p_limit not between 1 and 50/);assert.match(n,/exception when sqlstate 'P0601'/);
 assert.doesNotMatch(n,/grant select\([^;]*(?:content|proposed_by|billing_request_id)[^;]*\) on ai_knowledge\.[^;]+to sample_client_review_exec/);
 assert.doesNotMatch(n,/grant (?:insert|update|delete|all)[^;]+to sample_client_review_exec/i);
});

test('fresh review detail is separate, selected, versioned, read only and bounded',()=>{
 assert.equal(count(n,/^create function ai_knowledge\.read_review_detail_v1\(/gm),1);
 assert.match(n,/alter function ai_knowledge\.read_review_detail_v1[^;]+owner to sample_client_detail_exec/);
 assert.match(n,/grant execute on function ai_knowledge\.read_review_detail_v1[^;]+to sample_client_conv_write/);
 assert.match(n,/revoke all on function ai_knowledge\.read_review_detail_v1[^;]+from public,anon,authenticated,service_role,supabase_auth_admin/);
 assert.equal(count(n,/create policy review_detail_read on ai_knowledge\./g),3);
 assert.match(n,/revoke create on schema ai_knowledge from sample_client_detail_exec/);
 assert.match(n,/r\.version is distinct from p_version/);assert.match(n,/item_count>50/);assert.match(n,/item_bytes>196608/);assert.match(n,/octet_length\(result::text\)>262144/);
 assert.match(n,/exception when sqlstate 'P0602'/);
 assert.doesNotMatch(n,/grant (?:insert|update|delete|all)[^;]+to sample_client_detail_exec/i);
 assert.doesNotMatch(n,/grant select\([^;]*(?:proposed_by|billing_request_id|idempotency_key)[^;]*\) on ai_knowledge\.[^;]+to sample_client_detail_exec/);
 assert.doesNotMatch(n,/grant execute on function ai_knowledge\.read_review_detail_v1[^;]+to sample_client_review_exec/);
});

test('fresh review current is selected, versioned, current-pointer only and read only',()=>{
 assert.equal(count(n,/^create function ai_knowledge\.read_review_current_v1\(/gm),1);
 assert.equal(count(n,/create policy review_current_read on ai_knowledge\./g),10);
 assert.match(n,/alter function ai_knowledge\.read_review_current_v1[^;]+owner to sample_client_compare_exec/);
 assert.match(n,/grant execute on function ai_knowledge\.read_review_current_v1[^;]+to sample_client_conv_write/);
 assert.match(n,/revoke all on function ai_knowledge\.read_review_current_v1[^;]+from public,anon,authenticated,service_role,supabase_auth_admin/);
 assert.match(n,/revoke create on schema ai_knowledge from sample_client_compare_exec/);
 assert.match(n,/r\.version is distinct from p_version/);assert.match(n,/total_refs>100/);assert.match(n,/item_bytes>196608/);assert.match(n,/octet_length\(result::text\)>262144/);
 assert.match(n,/learning_fact_v3/);assert.match(n,/stored_references_only/);assert.match(n,/directMinimumRole/);
 assert.match(n,/exception when sqlstate 'P0622'/);
 assert.doesNotMatch(n,/grant (?:insert|update|delete|all)[^;\n]* to sample_client_compare_exec/i);
});

test('fresh review decision rejects or resolves only, with private executor and bounded grants',()=>{
 assert.equal(count(n,/^create function ai_knowledge\.decide_review_v1\(/gm),1);
 assert.equal(count(n,/^create function ai_knowledge\.read_review_queue_v2\(/gm),1);
 assert.match(n,/alter function ai_knowledge\.decide_review_v1[^;]+owner to sample_client_decide_exec/);
 assert.match(n,/alter function ai_knowledge\.read_review_queue_v2[^;]+owner to sample_client_review_exec/);
 assert.match(n,/grant execute on function ai_knowledge\.decide_review_v1[^;]+to sample_client_conv_write/);
 assert.match(n,/revoke all on function ai_knowledge\.decide_review_v1[^;]+from public,anon,authenticated,service_role,supabase_auth_admin/);
 assert.match(n,/revoke create on schema ai_knowledge from sample_client_decide_exec/);
 assert.match(n,/revoke create on schema ai_knowledge from sample_client_review_exec/);
 assert.equal(count(n,/create policy review_decision_(?:read|update|insert) on ai_knowledge\./g),8);
 assert.equal(count(n,/create policy review_queue_resolution_read on ai_knowledge\./g),1);
 assert.match(n,/create unique index review_decision_once_idx/);
 assert.match(n,/exception when sqlstate 'P0611'/);
 // No delete, no knowledge or marker mutation, no approval path in this step.
 assert.doesNotMatch(n,/grant (?:delete|truncate|all)[^;]+to sample_client_decide_exec/i);
 assert.doesNotMatch(n,/grant (?:insert|update)[^;]+on ai_knowledge\.(?:knowledge_|categor|attribute|relation|conversation)[^;]+to sample_client_decide_exec/i);
 // Approval belongs to the separate 06D-2 executor, never to the reject executor.
 assert.doesNotMatch(n,/create policy review_decision_[^\n]*approve/);
 assert.doesNotMatch(n,/grant (?:insert|update|delete|all)[^;]+to sample_client_review_exec/i);
});

test('fresh review approval: private executor, bounded insert/update grants, no delete, all-or-nothing fixture',()=>{
 assert.equal(count(n,/^create function ai_knowledge\.approve_review_v1\(/gm),1);
 assert.match(n,/alter function ai_knowledge\.approve_review_v1[^;]+owner to sample_client_approve_exec/);
 assert.match(n,/grant execute on function ai_knowledge\.approve_review_v1[^;]+to sample_client_conv_write/);
 assert.match(n,/revoke all on function ai_knowledge\.approve_review_v1[^;]+from public,anon,authenticated,service_role,supabase_auth_admin/);
 assert.match(n,/revoke create on schema ai_knowledge from sample_client_approve_exec/);
 assert.equal(count(n,/create policy review_approval_(?:read|update|insert) on ai_knowledge\./g),17);
 assert.match(n,/create unique index review_approval_once_idx/);
 assert.match(n,/exception when sqlstate 'P0612'/);
 assert.doesNotMatch(n,/grant (?:delete|truncate|all|references)[^;]+to sample_client_approve_exec/i);
 assert.doesNotMatch(n,/grant (?:insert|update)[^;]+on ai_knowledge\.(?:attribute|knowledge_relations|relation_revisions|conversation)[^;]+to sample_client_approve_exec/i);
 // Approval executor never touches billing or the conversation tables.
 assert.doesNotMatch(n,/grant [^;]+on ai_knowledge\.conversation[^;]+to sample_client_approve_exec/i);
 assert.doesNotMatch(n,/grant [^;]+ai_billing[^;]+to sample_client_approve_exec/i);
});

test('fresh approval with edits: v2 owned by the same executor, no new role, grant or policy',()=>{
 assert.equal(count(n,/^create function ai_knowledge\.approve_review_v2\(/gm),1);
 assert.match(n,/alter function ai_knowledge\.approve_review_v2[^;]+owner to sample_client_approve_exec/);
 assert.match(n,/grant execute on function ai_knowledge\.approve_review_v2[^;]+to sample_client_conv_write/);
 assert.match(n,/revoke all on function ai_knowledge\.approve_review_v2[^;]+from public,anon,authenticated,service_role,supabase_auth_admin/);
 assert.ok(n.indexOf('create function ai_knowledge.approve_review_v2(')>n.indexOf('create function ai_knowledge.approve_review_v1('));
 assert.match(n,/exception when sqlstate 'P0613'/);
 assert.equal(count(n,/create policy review_approval_(?:read|update|insert) on ai_knowledge\./g),17);
 // 06D-3 added no role; 06E-1 adds the history reader, 06E-2 the restore executor, 09-1 the work executor (18 in total).
 assert.equal(count(n,/create role %I nologin nosuperuser/g),18);
});

test('fresh review history: read-only executor, seven SELECT policies, exact column grants, two stable functions',()=>{
 for(const f of ['read_review_history_v1','read_review_history_detail_v1']){
  assert.equal(count(n,new RegExp(`^create function ai_knowledge\\.${f}\\(`,'gm')),1);
  assert.match(n,new RegExp(`alter function ai_knowledge\\.${f}[^;]+owner to sample_client_history_exec`));
  assert.match(n,new RegExp(`grant execute on function ai_knowledge\\.${f}[^;]+to sample_client_conv_write`));
  assert.match(n,new RegExp(`revoke all on function ai_knowledge\\.${f}[^;]+from public,anon,authenticated,service_role,supabase_auth_admin`));
 }
 assert.equal(count(n,/create policy review_history_read on ai_knowledge\.[a-z_]+ for select to %I/g),7);
 assert.doesNotMatch(n,/create policy review_history_[a-z]+ on ai_knowledge\.[a-z_]+ for (?:insert|update|delete|all)/);
 assert.doesNotMatch(n,/grant (?:insert|update|delete|truncate|references|trigger)[^;]* to sample_client_history_exec/i);
 assert.doesNotMatch(n,/grant [^;]+ai_billing[^;]+to sample_client_history_exec/i);
 assert.equal(count(n,/^grant select\([^)]+\) on ai_knowledge\.[a-z_]+ to sample_client_history_exec;$/gm),7);
 assert.match(n,/revoke create on schema ai_knowledge from sample_client_history_exec/);
 assert.match(n,/exception when sqlstate 'P0614'/);
 assert.ok(n.indexOf('create function ai_knowledge.read_review_history_v1(')>n.indexOf('create function ai_knowledge.approve_review_v2('));
});

test('fresh knowledge restore: own executor, eight policies, append-only revision insert, CAS pointer update',()=>{
 for(const f of ['read_knowledge_revisions_v1','restore_knowledge_revision_v1']){
  assert.equal(count(n,new RegExp(`^create function ai_knowledge\\.${f}\\(`,'gm')),1);
  assert.match(n,new RegExp(`alter function ai_knowledge\\.${f}[^;]+owner to sample_client_restore_exec`));
  assert.match(n,new RegExp(`grant execute on function ai_knowledge\\.${f}[^;]+to sample_client_conv_write`));
  assert.match(n,new RegExp(`revoke all on function ai_knowledge\\.${f}[^;]+from public,anon,authenticated,service_role,supabase_auth_admin`));
 }
 assert.equal(count(n,/create policy knowledge_restore_(?:read|update|insert) on ai_knowledge\./g),8);
 assert.doesNotMatch(n,/create policy knowledge_restore_[a-z]+ on ai_knowledge\.[a-z_]+ for (?:delete|all)/);
 assert.doesNotMatch(n,/grant (?:delete|truncate|references|trigger)[^;]* to sample_client_restore_exec/i);
 assert.match(n,/grant update\(current_revision_no,updated_at\) on ai_knowledge\.knowledge_entries to sample_client_restore_exec;/);
 assert.equal(count(n,/^grant update\([^)]+\) on ai_knowledge\.[a-z_]+ to sample_client_restore_exec;$/gm),1);
 assert.equal(count(n,/^grant insert\([^)]+\) on ai_knowledge\.(?:knowledge_revisions|audit_events) to sample_client_restore_exec;$/gm),2);
 assert.match(n,/create unique index knowledge_restore_once_idx on ai_knowledge\.audit_events\(client_id,correlation_id\) where action='knowledge\.revision\.restore'/);
 assert.match(n,/revoke create on schema ai_knowledge from sample_client_restore_exec/);
 assert.match(n,/exception when sqlstate 'P0615'/);
 assert.ok(n.indexOf('create function ai_knowledge.read_knowledge_revisions_v1(')>n.indexOf('create function ai_knowledge.read_review_history_v1('));
});
