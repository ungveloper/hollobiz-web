-- STEP 05D | __CLIENT_ID__ | per-fact access suggestions; staging only; no approval or credentials.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; w text:=c||'_conv_write';
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if to_regprocedure('ai_knowledge.record_learning_draft_v2(text,uuid,uuid,uuid,uuid,uuid,jsonb)') is not null or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.record_learning_draft_v1(text,uuid,uuid,uuid,uuid,uuid,jsonb)') and p.prosecdef and r.rolname=e and has_function_privilege(w,p.oid,'EXECUTE')) then raise exception 'STOP: already installed or unexpected state'; end if;
 if to_regprocedure('ai_knowledge.read_learning_catalog_v1(text,text)') is null or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid)') and p.prosecdef and r.rolname=e and has_function_privilege(w,p.oid,'EXECUTE')) or (select count(*) from pg_roles where rolname in(e,w) and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls) and (rolname=w or not rolcanlogin))<>2 or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname in(e,w)) or has_schema_privilege(e,'ai_knowledge','CREATE') or has_schema_privilege(w,'ai_knowledge','CREATE') then raise exception 'STOP: conversation boundary missing'; end if;
 if exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relkind='r' and (not a.relrowsecurity or has_table_privilege(w,a.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,a.oid,'SELECT,INSERT,UPDATE,REFERENCES') or (a.relname in ('categories','category_revisions','attribute_definitions','attribute_revisions','knowledge_entries','knowledge_revisions','knowledge_relations','relation_revisions','approval_events') and (has_table_privilege(e,a.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,a.oid,'INSERT,UPDATE,REFERENCES'))))) then raise exception 'STOP: unsafe writer privileges'; end if;
 if exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relname in ('change_requests','change_items') and (has_table_privilege(e,a.oid,'UPDATE,DELETE,TRUNCATE') or has_any_column_privilege(e,a.oid,'UPDATE'))) then raise exception 'STOP: unsafe staging grants'; end if;
 execute format('grant create on schema ai_knowledge to %I',e);
end; $$;
create function ai_knowledge.record_learning_draft_v2(p_client text,p_actor uuid,p_conversation uuid,p_user uuid,p_answer_billing uuid,p_structure_billing uuid,p_plan jsonb) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare source text; source_intent text; proposal jsonb; attr jsonb; fact jsonb; snapshot jsonb; snapshots jsonb:='[]'::jsonb; seen text[]:=array[]::text[]; span_starts integer[]:=array[]::integer[]; span_ends integer[]:=array[]::integer[]; pos integer; finish_pos integer; idx integer; item_id uuid; matching integer:=0; fact_text text;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_conversation is null or p_user is null or p_answer_billing is null or p_structure_billing is null or p_answer_billing=p_structure_billing or jsonb_typeof(p_plan) is distinct from 'object' or octet_length(p_plan::text)>65536 then return 'INVALID_INPUT'; end if;
 if not (p_plan ?& array['intent','proposals']) or (select count(*) from jsonb_object_keys(p_plan))<>2 or p_plan->>'intent' is null or p_plan->>'intent' not in ('learning','mixed') or jsonb_typeof(p_plan->'proposals') is distinct from 'array' then return 'INVALID_INPUT'; end if;
 if jsonb_array_length(p_plan->'proposals') not between 1 and 8 then return 'INVALID_INPUT'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:conversation:v1:'||p_client||':'||p_conversation::text,0));
 select u.content,u.intent into source,source_intent from ai_knowledge.conversations c join ai_knowledge.conversation_messages u on u.client_id=c.client_id and u.conversation_id=c.id join ai_knowledge.conversation_messages a on a.client_id=c.client_id and a.conversation_id=c.id and a.seq=u.seq+1 where c.client_id=p_client and c.id=p_conversation and c.actor_user_id=p_actor and c.status='active' and c.mode='auto' and u.id=p_user and u.role='user' and a.role='assistant' and a.billing_request_id=p_answer_billing;
 if source is null or source_intent is distinct from p_plan->>'intent' then return 'SOURCE_NOT_READY'; end if;
 if (select count(*) from ai_billing.requests where client_id=p_client and actor_user_id=p_actor and request_id in(p_answer_billing,p_structure_billing) and status='completed' and cost_status in ('estimated','unavailable'))<>2 or exists(select 1 from ai_knowledge.conversation_messages where billing_request_id=p_structure_billing) then return 'BILLING_NOT_SETTLED'; end if;
 for proposal in select value from jsonb_array_elements(p_plan->'proposals') loop
  if jsonb_typeof(proposal) is distinct from 'object' then return 'INVALID_INPUT'; end if;
  if not (proposal ?& array['category_id','new_category_name','base_revision_no','evidence','attributes','facts']) or (select count(*) from jsonb_object_keys(proposal))<>6 or jsonb_typeof(proposal->'evidence') is distinct from 'string' or length(btrim(proposal->>'evidence')) not between 1 and 500 or strpos(source,proposal->>'evidence')=0 or jsonb_typeof(proposal->'attributes') is distinct from 'array' then return 'INVALID_INPUT'; end if;
  if jsonb_array_length(proposal->'attributes')>12 or jsonb_typeof(proposal->'facts') is distinct from 'array' then return 'INVALID_INPUT'; end if;
  if jsonb_array_length(proposal->'facts') not between 1 and 8 then return 'INVALID_INPUT'; end if;
  if ((jsonb_typeof(proposal->'category_id')='string' and proposal->>'category_id' ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' and proposal->'new_category_name'='null'::jsonb and jsonb_typeof(proposal->'base_revision_no')='number' and proposal->>'base_revision_no' ~ '^[1-9][0-9]{0,9}$') or (proposal->'category_id'='null'::jsonb and proposal->'base_revision_no'='null'::jsonb and jsonb_typeof(proposal->'new_category_name')='string' and length(btrim(proposal->>'new_category_name')) between 1 and 200)) is distinct from true then return 'INVALID_INPUT'; end if;
  for attr in select value from jsonb_array_elements(proposal->'attributes') loop
   if jsonb_typeof(attr) is distinct from 'object' then return 'INVALID_INPUT'; end if;
   if not (attr ?& array['attribute_id','new_label','data_type','evidence','base_revision_no']) or (select count(*) from jsonb_object_keys(attr))<>5 or jsonb_typeof(attr->'evidence') is distinct from 'string' or length(btrim(attr->>'evidence')) not between 1 and 500 or strpos(source,attr->>'evidence')=0 or jsonb_typeof(attr->'data_type') is distinct from 'string' then return 'INVALID_INPUT'; end if;
   if ((jsonb_typeof(proposal->'category_id')='string' and jsonb_typeof(attr->'attribute_id')='string' and attr->>'attribute_id' ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' and attr->'new_label'='null'::jsonb and jsonb_typeof(attr->'base_revision_no')='number' and attr->>'base_revision_no' ~ '^[1-9][0-9]{0,9}$' and attr->>'data_type' in ('text','number','boolean','date','datetime','enum','json','reference')) or (attr->'attribute_id'='null'::jsonb and attr->'base_revision_no'='null'::jsonb and jsonb_typeof(attr->'new_label')='string' and length(btrim(attr->>'new_label')) between 1 and 200 and attr->>'data_type' in ('text','number','boolean','date','datetime'))) is distinct from true then return 'INVALID_INPUT'; end if;
   if (select count(*) from jsonb_array_elements(proposal->'facts') q(value) where strpos(q.value->>'evidence',attr->>'evidence')>0)<>1 then return 'INVALID_INPUT'; end if;
  end loop;
  for fact in select value from jsonb_array_elements(proposal->'facts') loop
   if jsonb_typeof(fact) is distinct from 'object' then return 'INVALID_INPUT'; end if;
   if not (fact ?& array['evidence','suggested_minimum_role','uncertain']) or (select count(*) from jsonb_object_keys(fact))<>3 or jsonb_typeof(fact->'evidence') is distinct from 'string' or jsonb_typeof(fact->'suggested_minimum_role') is distinct from 'string' or jsonb_typeof(fact->'uncertain') is distinct from 'boolean' then return 'INVALID_INPUT'; end if;
   fact_text:=fact->>'evidence'; pos:=strpos(source,fact_text); finish_pos:=pos+char_length(fact_text);
   if char_length(fact_text)>500 or fact_text !~ '[^[:space:]]' or pos=0 or strpos(substr(source,pos+1),fact_text)>0 or cardinality(seen)>=8 or fact_text=any(seen) or exists(select 1 from unnest(span_starts,span_ends) as x(s,e) where pos<x.e and finish_pos>x.s) or fact->>'suggested_minimum_role' not in ('public','staff','admin','owner') or (fact->'uncertain'='true'::jsonb and fact->>'suggested_minimum_role'<>'owner') then return 'INVALID_INPUT'; end if;
   seen:=array_append(seen,fact_text);span_starts:=array_append(span_starts,pos);span_ends:=array_append(span_ends,finish_pos);
   snapshot:=jsonb_build_object('format','learning_fact_v2','intent',p_plan->'intent','category',proposal-'facts'-'attributes'-'evidence','fact',fact,'attributes',(select coalesce(jsonb_agg(q.value order by q.ord),'[]'::jsonb) from jsonb_array_elements(proposal->'attributes') with ordinality q(value,ord) where strpos(fact_text,q.value->>'evidence')>0));
   snapshots:=snapshots||jsonb_build_array(snapshot);
  end loop;
 end loop;
 if exists(select 1 from ai_knowledge.change_requests where id=p_user or structure_billing_request_id=p_structure_billing or source_message_id=p_user) then
  if not exists(select 1 from ai_knowledge.change_requests r where r.id=p_user and r.client_id=p_client and r.conversation_id=p_conversation and r.source_message_id=p_user and r.proposed_by=p_actor and r.structure_billing_request_id=p_structure_billing and r.status='draft' and r.version=1) or (select count(*) from ai_knowledge.change_items where change_request_id=p_user)<>jsonb_array_length(snapshots) then return 'CONFLICT'; end if;
  for snapshot,idx in select value,ord::integer from jsonb_array_elements(snapshots) with ordinality q(value,ord) loop
   item_id:=md5('learning-fact-v2:'||p_user::text||':'||idx::text)::uuid;
   if exists(select 1 from ai_knowledge.change_items i where i.id=item_id and i.client_id=p_client and i.change_request_id=p_user and i.idempotency_key=item_id and i.status='draft' and i.target_type='entry' and i.operation='create' and i.target_id is null and i.base_revision_no is null and i.before_snapshot is null and i.proposed_minimum_role='owner' and i.required_approval_role='owner' and i.proposed_snapshot=snapshot) then matching:=matching+1; end if;
  end loop;
  if matching=jsonb_array_length(snapshots) then return 'ALREADY_SAVED'; end if;
  return 'CONFLICT';
 end if;
 insert into ai_knowledge.change_requests(id,client_id,conversation_id,source_message_id,proposed_by,status,structure_billing_request_id) values(p_user,p_client,p_conversation,p_user,p_actor,'draft',p_structure_billing);
 for snapshot,idx in select value,ord::integer from jsonb_array_elements(snapshots) with ordinality q(value,ord) loop
  item_id:=md5('learning-fact-v2:'||p_user::text||':'||idx::text)::uuid;
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(item_id,p_client,p_user,'entry','create',snapshot,'owner','owner','draft',item_id);
 end loop;
 return 'SAVED';
exception when unique_violation then return 'CONFLICT';
end; $$;
revoke all on function ai_knowledge.record_learning_draft_v2(text,uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.record_learning_draft_v2(text,uuid,uuid,uuid,uuid,uuid,jsonb) owner to __CLIENT_ID___conv_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___conv_exec;
grant execute on function ai_knowledge.record_learning_draft_v2(text,uuid,uuid,uuid,uuid,uuid,jsonb) to __CLIENT_ID___conv_write;
revoke execute on function ai_knowledge.record_learning_draft_v1(text,uuid,uuid,uuid,uuid,uuid,jsonb) from __CLIENT_ID___conv_write;

do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; w text:=c||'_conv_write'; p regprocedure:='ai_knowledge.record_learning_draft_v2(text,uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure; a uuid; b uuid; b2 uuid; cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); plan jsonb:='{"intent":"learning","proposals":[{"category_id":null,"new_category_name":"Verification","base_revision_no":null,"evidence":"verification","attributes":[{"attribute_id":null,"new_label":"First","data_type":"text","evidence":"verification","base_revision_no":null},{"attribute_id":null,"new_label":"Second","data_type":"text","evidence":"input","base_revision_no":null}],"facts":[{"evidence":"verification","suggested_minimum_role":"public","uncertain":false},{"evidence":"input","suggested_minimum_role":"owner","uncertain":true}]}]}'::jsonb; v text; before_rows jsonb; after_rows jsonb;
begin
 if has_function_privilege(w,'ai_knowledge.record_learning_draft_v1(text,uuid,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') or not has_function_privilege(w,p,'EXECUTE') or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_roles r where r.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_knowledge_read',c||'_knowledge_exec','hollobiz_install_sync_writer') and has_function_privilege(r.oid,p,'EXECUTE')) or exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relkind='r' and (has_table_privilege(w,a.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,a.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) or has_table_privilege(e,'ai_knowledge.change_requests','UPDATE,DELETE,TRUNCATE') or has_any_column_privilege(e,'ai_knowledge.change_requests','UPDATE') or has_table_privilege(e,'ai_knowledge.change_items','UPDATE,DELETE,TRUNCATE') or has_any_column_privilege(e,'ai_knowledge.change_items','UPDATE') then raise exception 'STOP: draft grants'; end if;
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.attribute_definitions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.approval_events)) into before_rows;
 if ai_knowledge.record_learning_draft_v2(c||'_other',gen_random_uuid(),cv,u,m,gen_random_uuid(),plan) is distinct from 'INVALID_INPUT' or ai_knowledge.record_learning_draft_v2(c,gen_random_uuid(),cv,u,m,gen_random_uuid(),plan) is distinct from 'SOURCE_NOT_READY' then raise exception 'STOP: draft tenant/source guard'; end if;
 select x.actor_user_id,x.request_id,y.request_id into a,b,b2 from ai_billing.requests x join ai_billing.requests y on y.client_id=x.client_id and y.actor_user_id=x.actor_user_id and y.request_id<>x.request_id where x.client_id=c and x.status='completed' and y.status='completed' and x.cost_status in ('estimated','unavailable') and y.cost_status in ('estimated','unavailable') and not exists(select 1 from ai_knowledge.conversation_messages z where z.billing_request_id in(x.request_id,y.request_id)) and not exists(select 1 from ai_knowledge.change_requests z where z.structure_billing_request_id in(x.request_id,y.request_id)) limit 1;
 if b is null and c in ('hollobiz','cheongmaek') then raise exception 'STOP: expected unused settled billing pair missing; review'; end if;
 if b is not null then
  begin
   v:=ai_knowledge.record_completed_turn_v1(c,a,cv,u,m,'verification input','verification output','learning',b);
   if v is distinct from 'SAVED' then raise exception 'STOP: draft source probe'; end if;
   v:=ai_knowledge.record_learning_draft_v2(c,a,cv,u,b,gen_random_uuid(),plan);
   if v is distinct from 'BILLING_NOT_SETTLED' then raise exception 'STOP: draft billing probe'; end if;
   v:=ai_knowledge.record_learning_draft_v2(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,evidence}','"invented"'));
   if v is distinct from 'INVALID_INPUT' then raise exception 'STOP: draft evidence probe'; end if;
   v:=ai_knowledge.record_learning_draft_v2(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,facts,1,suggested_minimum_role}','"public"'));
   if v is distinct from 'INVALID_INPUT' then raise exception 'STOP: uncertain role probe'; end if;
   v:=ai_knowledge.record_learning_draft_v2(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,facts,1,evidence}','"verification"'));
   if v is distinct from 'INVALID_INPUT' then raise exception 'STOP: overlapping evidence probe'; end if;
   v:=ai_knowledge.record_learning_draft_v2(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,attributes,0,evidence}','"verification input"'));
   if v is distinct from 'INVALID_INPUT' then raise exception 'STOP: cross-fact attribute probe'; end if;
   v:=ai_knowledge.record_learning_draft_v2(c,a,cv,u,b,b2,plan);
   if v is distinct from 'SAVED' then raise exception 'STOP: draft save probe (%)',v; end if;
   if not exists(select 1 from ai_knowledge.change_requests where id=u and status='draft' and structure_billing_request_id=b2) or (select count(*) from ai_knowledge.change_items where change_request_id=u and status='draft' and proposed_minimum_role='owner' and required_approval_role='owner' and proposed_snapshot->>'format'='learning_fact_v2')<>2 or (select count(distinct proposed_snapshot->'fact'->>'suggested_minimum_role') from ai_knowledge.change_items where change_request_id=u)<>2 or exists(select 1 from ai_knowledge.change_items i where i.change_request_id=u and (jsonb_array_length(i.proposed_snapshot->'attributes')<>1 or i.proposed_snapshot->'attributes'->0->>'evidence' is distinct from i.proposed_snapshot->'fact'->>'evidence')) then raise exception 'STOP: draft row mismatch'; end if;
   v:=ai_knowledge.record_learning_draft_v2(c,a,cv,u,b,b2,plan);
   if v is distinct from 'ALREADY_SAVED' then raise exception 'STOP: draft replay'; end if;
   v:=ai_knowledge.record_learning_draft_v2(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,facts,0,suggested_minimum_role}','"staff"'));
   if v is distinct from 'CONFLICT' then raise exception 'STOP: draft conflict'; end if;
   raise exception 'intentional learning draft rollback' using errcode='P05D0';
  exception when sqlstate 'P05D0' then null;
  end;
 end if;
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.attribute_definitions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.approval_events)) into after_rows;
 if before_rows is distinct from after_rows or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: persistent probe rows or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 05D SQL PASS' as result,(select count(*) from ai_knowledge.change_requests) as change_requests,(select count(*) from ai_knowledge.change_items) as change_items;
