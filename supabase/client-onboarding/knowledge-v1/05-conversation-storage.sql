-- STEP 05B-1 | __CLIENT_ID__ | completed-turn storage boundary. No login credential.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; w text:=c||'_conv_write'; t text;
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb or to_regprocedure('ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)') is null then raise exception 'STOP: wrong tenant or installation'; end if;
 if exists(select 1 from pg_roles where rolname in (e,w)) or to_regprocedure('ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid)') is not null or exists(select 1 from information_schema.columns where table_schema='ai_knowledge' and table_name='conversation_messages' and column_name='intent') then raise exception 'STOP: already installed or unexpected state'; end if;
 if exists(select 1 from ai_knowledge.conversations) or exists(select 1 from ai_knowledge.conversation_messages) then raise exception 'STOP: existing conversations require migration review'; end if;
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',w);
 execute format('grant %I to %I',e,current_user);
 execute format('grant usage,create on schema ai_knowledge to %I',e);
 execute format('grant usage on schema ai_knowledge to %I',w);
 -- Executor can check only a settled billing reference; writer cannot access billing at all.
 execute format('grant usage on schema ai_billing to %I',e);
 execute format('grant select(request_id,client_id,actor_user_id,status,cost_status) on ai_billing.requests to %I',e);
 execute format('create policy conversation_billing_reference on ai_billing.requests for select to %I using(client_id=%L)',e,c);
 foreach t in array array['conversations','conversation_messages'] loop
  execute format('create policy conversation_executor_read on ai_knowledge.%I for select to %I using(client_id=%L)',t,e,c);
  execute format('create policy conversation_executor_insert on ai_knowledge.%I for insert to %I with check(client_id=%L)',t,e,c);
 end loop;
 execute format('create policy conversation_executor_touch on ai_knowledge.conversations for update to %I using(client_id=%L) with check(client_id=%L)',e,c,c);
end; $$;
alter table ai_knowledge.conversation_messages add column intent text;
alter table ai_knowledge.conversation_messages add constraint conversation_message_intent_check check((role='user' and intent is not null and intent in ('general','question','learning','mixed','uncertain','unclassified')) or (role='assistant' and intent is null));
create unique index conversation_messages_billing_once_idx on ai_knowledge.conversation_messages(billing_request_id) where billing_request_id is not null;
grant select(id,client_id,actor_user_id,mode,status),insert(id,client_id,actor_user_id,mode),update(updated_at) on ai_knowledge.conversations to __CLIENT_ID___conv_exec;
grant select(id,client_id,conversation_id,seq,role,content,billing_request_id,intent),insert(id,client_id,conversation_id,seq,role,content,billing_request_id,intent) on ai_knowledge.conversation_messages to __CLIENT_ID___conv_exec;
-- Trusted server only: actor and billing IDs must come from a verified session and settlement, never the browser.
-- No approved knowledge, categories, change requests, membership, or billing writes.
create function ai_knowledge.record_completed_turn_v1(p_client text,p_actor uuid,p_conversation uuid,p_user uuid,p_assistant uuid,p_input text,p_output text,p_intent text,p_billing uuid) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare n bigint;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_conversation is null or p_user is null or p_assistant is null or p_user=p_assistant or p_billing is null or p_input is null or p_input !~ '[^[:space:]]' or length(p_input)>4000 or octet_length(p_input)>16000 or p_output is null or p_output !~ '[^[:space:]]' or octet_length(p_output)>65536 or p_intent is null or p_intent not in ('general','question','learning','mixed','uncertain','unclassified') then return 'INVALID_INPUT'; end if;
 if not exists(select 1 from ai_billing.requests where request_id=p_billing and client_id=p_client and actor_user_id=p_actor and status='completed' and cost_status in ('estimated','unavailable')) then return 'BILLING_NOT_SETTLED'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:conversation:v1:'||p_client||':'||p_conversation::text,0));
 if exists(select 1 from ai_knowledge.conversations where id=p_conversation and (actor_user_id<>p_actor or client_id<>p_client or status<>'active' or mode<>'auto')) then return 'ACCESS_DENIED'; end if;
 if exists(select 1 from ai_knowledge.conversation_messages where id in (p_user,p_assistant) or billing_request_id=p_billing) then
  if exists(select 1 from ai_knowledge.conversations c join ai_knowledge.conversation_messages u on u.client_id=c.client_id and u.conversation_id=c.id join ai_knowledge.conversation_messages a on a.client_id=c.client_id and a.conversation_id=c.id and a.seq=u.seq+1 where c.id=p_conversation and c.client_id=p_client and c.actor_user_id=p_actor and u.id=p_user and u.role='user' and u.content=p_input and u.intent=p_intent and u.billing_request_id is null and a.id=p_assistant and a.role='assistant' and a.content=p_output and a.billing_request_id=p_billing) then return 'ALREADY_SAVED'; end if;
  return 'CONFLICT';
 end if;
 if not exists(select 1 from ai_knowledge.conversations where id=p_conversation and client_id=p_client) then insert into ai_knowledge.conversations(id,client_id,actor_user_id,mode) values(p_conversation,p_client,p_actor,'auto'); end if;
 select coalesce(max(seq),0) into n from ai_knowledge.conversation_messages where client_id=p_client and conversation_id=p_conversation;
 if n>9223372036854775805 then raise exception 'Conversation sequence exhausted'; end if;
 insert into ai_knowledge.conversation_messages(id,client_id,conversation_id,seq,role,content,billing_request_id,intent) values(p_user,p_client,p_conversation,n+1,'user',p_input,null,p_intent),(p_assistant,p_client,p_conversation,n+2,'assistant',p_output,p_billing,null);
 update ai_knowledge.conversations set updated_at=clock_timestamp() where client_id=p_client and id=p_conversation;
 return 'SAVED';
exception when unique_violation then return 'CONFLICT';
end; $$;
revoke all on function ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid) owner to __CLIENT_ID___conv_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___conv_exec;
grant execute on function ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid) to __CLIENT_ID___conv_write;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; w text:=c||'_conv_write'; p regprocedure:='ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid)'::regprocedure; r record; a uuid; b uuid; cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); before_billing bigint; before_changes bigint;
begin
 if (select count(*) from pg_roles where rolname in (e,w) and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))<>2 or exists(select 1 from pg_auth_members x join pg_roles y on y.oid=x.member where y.rolname in(e,w)) or not has_function_privilege(w,p,'EXECUTE') or has_schema_privilege(w,'ai_billing','USAGE,CREATE') or has_schema_privilege(w,'ai_knowledge','CREATE') or has_schema_privilege(e,'ai_knowledge','CREATE') then raise exception 'STOP: conversation role boundary'; end if;
 if exists(select 1 from pg_class x join pg_namespace y on y.oid=x.relnamespace where y.nspname='ai_knowledge' and x.relkind='r' and (has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) or has_any_column_privilege(e,'ai_billing.requests','INSERT,UPDATE,REFERENCES') or has_table_privilege(e,'ai_billing.requests','INSERT,UPDATE,DELETE,TRUNCATE') or exists(select 1 from pg_class x join pg_namespace y on y.oid=x.relnamespace where y.nspname='ai_knowledge' and x.relkind='r' and x.relname not in ('conversations','conversation_messages') and (has_table_privilege(e,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) or exists(select 1 from pg_namespace y where y.nspname='platform' and (has_schema_privilege(w,y.oid,'USAGE,CREATE') or has_schema_privilege(e,y.oid,'USAGE,CREATE'))) then raise exception 'STOP: excessive conversation grants'; end if;
 for r in select oid,rolname from pg_roles where rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_knowledge_read',c||'_knowledge_exec','hollobiz_install_sync_writer') loop
  if has_function_privilege(r.oid,p,'EXECUTE') then raise exception 'STOP: unexpected function grant'; end if;
 end loop;
 select count(*) into before_billing from ai_billing.requests; select count(*) into before_changes from ai_knowledge.change_requests;
 if ai_knowledge.record_completed_turn_v1(c||'_other',gen_random_uuid(),cv,u,m,'test','test','question',gen_random_uuid()) is distinct from 'INVALID_INPUT' or ai_knowledge.record_completed_turn_v1(c,gen_random_uuid(),cv,u,m,'test','test','question',gen_random_uuid()) is distinct from 'BILLING_NOT_SETTLED' then raise exception 'STOP: tenant or billing guard'; end if;
 -- Existing projects use a pre-existing settled row in a rollback-only probe. Fresh projects have no billing rows; positive probe deferred until integration.
 select actor_user_id,request_id into a,b from ai_billing.requests where client_id=c and status='completed' and cost_status in ('estimated','unavailable') order by request_id limit 1;
 if b is null and c in ('hollobiz','cheongmaek') then raise exception 'STOP: expected settled billing row missing'; end if;
 if b is not null then
  begin
   if ai_knowledge.record_completed_turn_v1(c,a,cv,u,m,'verification input','verification output','question',b) is distinct from 'SAVED' then raise exception 'STOP: conversation save'; end if;
   if (select count(*) from ai_knowledge.conversation_messages where conversation_id=cv)<>2 or not exists(select 1 from ai_knowledge.conversation_messages where id=u and seq=1 and intent='question') or not exists(select 1 from ai_knowledge.conversation_messages where id=m and seq=2 and billing_request_id=b) then raise exception 'STOP: conversation rows'; end if;
   if ai_knowledge.record_completed_turn_v1(c,a,cv,u,m,'verification input','verification output','question',b) is distinct from 'ALREADY_SAVED' or ai_knowledge.record_completed_turn_v1(c,a,cv,u,m,'different','verification output','question',b) is distinct from 'CONFLICT' or ai_knowledge.record_completed_turn_v1(c,gen_random_uuid(),cv,u,m,'verification input','verification output','question',b) is distinct from 'BILLING_NOT_SETTLED' then raise exception 'STOP: replay or actor guard'; end if;
   raise exception 'intentional conversation test rollback' using errcode='P05B1';
  exception when sqlstate 'P05B1' then null;
  end;
 end if;
 if exists(select 1 from ai_knowledge.conversations) or exists(select 1 from ai_knowledge.conversation_messages) or before_billing<>(select count(*) from ai_billing.requests) or before_changes<>(select count(*) from ai_knowledge.change_requests) or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: unexpected persistent changes'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 05B-1 SQL PASS' as result,'NOLOGIN' as conversation_writer,(select count(*) from ai_knowledge.conversation_messages) as saved_messages;
