-- STEP 06B-2A | __CLIENT_ID__ | private root-server review detail, not approval.
-- Install while service requests are idle. No credentials or permanent fixture data.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_detail_exec'; q text:=c||'_review_exec'; w text:=c||'_conv_write';
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if exists(select 1 from pg_roles where rolname=e) or to_regprocedure('ai_knowledge.read_review_detail_v1(text,text,uuid,bigint)') is not null or exists(select 1 from pg_policies where schemaname='ai_knowledge' and policyname='review_detail_read') then raise exception 'STOP: already installed or unexpected detail state'; end if;
 if not exists(select 1 from pg_roles where rolname=w and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname=w) or has_schema_privilege(w,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe existing writer'; end if;
 if not exists(select 1 from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.read_review_queue_v1(text,text,timestamptz,uuid,integer)') and a.rolname=q and p.prosecdef and p.provolatile='s' and 'row_security=on'=any(p.proconfig) and p.prosrc=$queue$
begin
 if p_client is distinct from '__CLIENT_ID__' or p_kind is null or p_kind not in ('proposal','overflow') or p_limit is null or p_limit not between 1 and 50 or (p_after_at is null)<>(p_after_id is null) or (p_after_at is not null and not isfinite(p_after_at)) then return; end if;
 if p_kind='proposal' then
  return query select r.id,r.conversation_id,r.source_message_id,r.status,r.version,r.created_at from ai_knowledge.change_requests r
   where r.client_id=p_client and r.status in ('draft','pending','conflict') and (p_after_at is null or (r.created_at,r.id)<(p_after_at,p_after_id))
   order by r.created_at desc,r.id desc limit p_limit;
 else
  return query select m.id,m.conversation_id,m.id,m.intent,null::bigint,m.created_at from ai_knowledge.conversation_messages m
   where m.client_id=p_client and m.role='user' and m.intent='review_overflow' and (p_after_at is null or (m.created_at,m.id)<(p_after_at,p_after_id))
   order by m.created_at desc,m.id desc limit p_limit;
 end if;
end; $queue$ and not (a.rolcanlogin or a.rolsuper or a.rolcreatedb or a.rolcreaterole or a.rolinherit or a.rolreplication or a.rolbypassrls) and has_function_privilege(w,p.oid,'EXECUTE')) or has_column_privilege(q,'ai_knowledge.conversation_messages','content','SELECT') or has_any_column_privilege(q,'ai_knowledge.change_items','SELECT') then raise exception 'STOP: existing metadata boundary required'; end if;
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: existing writer direct access'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||c,0));
 lock table ai_knowledge.conversations,ai_knowledge.conversation_messages,ai_knowledge.change_requests,ai_knowledge.change_items in share row exclusive mode;
 if exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.conversation_messages where intent='review_overflow') then raise exception 'STOP: existing review data requires migration review'; end if;
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('grant %I to %I',e,current_user);
 execute format('grant usage,create on schema ai_knowledge to %I',e);
 execute format('create policy review_detail_read on ai_knowledge.change_requests for select to %I using(client_id=%L and status in (''draft'',''pending'',''conflict''))',e,c);
 execute format('create policy review_detail_read on ai_knowledge.change_items for select to %I using(client_id=%L and exists(select 1 from ai_knowledge.change_requests r where r.client_id=change_items.client_id and r.id=change_items.change_request_id and r.status in (''draft'',''pending'',''conflict'')))',e,c);
 execute format('create policy review_detail_read on ai_knowledge.conversation_messages for select to %I using(client_id=%L and role=''user'' and (intent=''review_overflow'' or exists(select 1 from ai_knowledge.change_requests r where r.client_id=conversation_messages.client_id and r.conversation_id=conversation_messages.conversation_id and r.source_message_id=conversation_messages.id and r.status in (''draft'',''pending'',''conflict''))))',e,c);
end; $$;
grant select(client_id,id,conversation_id,source_message_id,status,version,created_at) on ai_knowledge.change_requests to __CLIENT_ID___detail_exec;
grant select(client_id,id,change_request_id,target_type,target_id,operation,base_revision_no,before_snapshot,proposed_snapshot,proposed_minimum_role,required_approval_role,status) on ai_knowledge.change_items to __CLIENT_ID___detail_exec;
grant select(client_id,id,conversation_id,role,intent,content,created_at) on ai_knowledge.conversation_messages to __CLIENT_ID___detail_exec;
-- Explicit selection and version, one stable snapshot. No role/actor input, no assistant history, no billing or idempotency column output.
-- The stored snapshots are untrusted proposal data, NOT current approved knowledge or authorization to mutate.
create function ai_knowledge.read_review_detail_v1(p_client text,p_kind text,p_review_id uuid,p_version bigint) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare r record; m record; item_count bigint; item_bytes bigint; items jsonb:='[]'::jsonb; source jsonb:=null; result jsonb; at_time timestamptz; cv uuid; state text;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_kind is null or p_kind not in ('proposal','overflow') or p_review_id is null or (p_kind='proposal' and (p_version is null or p_version<=0)) or (p_kind='overflow' and p_version is not null) then return '{"status":"invalid"}'::jsonb; end if;
 if p_kind='proposal' then
  select q.id,q.conversation_id,q.source_message_id,q.status,q.version,q.created_at into r from ai_knowledge.change_requests q where q.client_id=p_client and q.id=p_review_id and q.status in ('draft','pending','conflict');
  if not found then return '{"status":"not_found"}'::jsonb; end if;
  if r.version is distinct from p_version then return '{"status":"stale"}'::jsonb; end if;
  cv:=r.conversation_id;state:=r.status;at_time:=r.created_at;
  if r.source_message_id is not null then
   select q.id,q.intent,q.content into m from ai_knowledge.conversation_messages q where q.client_id=p_client and q.conversation_id=r.conversation_id and q.id=r.source_message_id and q.role='user' and q.intent<>'review_overflow';
   if not found then return '{"status":"invalid"}'::jsonb; end if;
   if octet_length(m.content)>65536 then return '{"status":"too_large"}'::jsonb; end if;
   source:=jsonb_build_object('messageId',m.id,'intent',m.intent,'content',m.content);
  end if;
  -- Look ahead before constructing JSON. No truncated detail can masquerade as a complete proposal.
  select count(*) into item_count from (select i.id from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_review_id limit 51) bounded;
  if item_count>50 then return '{"status":"too_large"}'::jsonb; end if;
  if item_count=0 then return '{"status":"invalid"}'::jsonb; end if;
  select sum(coalesce(octet_length(i.before_snapshot::text),0)::bigint+octet_length(i.proposed_snapshot::text)::bigint) into item_bytes from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_review_id;
  if item_bytes is null or item_bytes>196608 then return '{"status":"too_large"}'::jsonb; end if;
  select jsonb_agg(jsonb_build_object('itemId',i.id,'targetType',i.target_type,'targetId',i.target_id,'operation',i.operation,'baseRevisionNo',i.base_revision_no,'beforeSnapshot',i.before_snapshot,'proposedSnapshot',i.proposed_snapshot,'proposedMinimumRole',i.proposed_minimum_role,'requiredApprovalRole',i.required_approval_role,'status',i.status) order by i.id) into items from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_review_id;
  if jsonb_array_length(items) is distinct from item_count then return '{"status":"invalid"}'::jsonb; end if;
 else
  select q.id,q.conversation_id,q.intent,q.content,q.created_at into m from ai_knowledge.conversation_messages q where q.client_id=p_client and q.id=p_review_id and q.role='user' and q.intent='review_overflow';
  if not found then return '{"status":"not_found"}'::jsonb; end if;
  if octet_length(m.content)>65536 then return '{"status":"too_large"}'::jsonb; end if;
  cv:=m.conversation_id;state:=m.intent;at_time:=m.created_at;
  source:=jsonb_build_object('messageId',m.id,'intent',m.intent,'content',m.content);
 end if;
 if not isfinite(at_time) or at_time<'1000-01-01T00:00:00Z'::timestamptz or at_time>='10000-01-01T00:00:00Z'::timestamptz then return '{"status":"invalid"}'::jsonb; end if;
 result:=jsonb_build_object('status','ok','detail',jsonb_build_object('kind',p_kind,'reviewId',p_review_id,'conversationId',cv,'reviewStatus',state,'requestVersion',p_version::text,'createdAt',to_char(at_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'source',source,'items',items));
 if octet_length(result::text)>262144 then return '{"status":"too_large"}'::jsonb; end if;
 return result;
end; $$;
revoke all on function ai_knowledge.read_review_detail_v1(text,text,uuid,bigint) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.read_review_detail_v1(text,text,uuid,bigint) owner to __CLIENT_ID___detail_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___detail_exec;
grant execute on function ai_knowledge.read_review_detail_v1(text,text,uuid,bigint) to __CLIENT_ID___conv_write;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_detail_exec'; w text:=c||'_conv_write'; q text:=c||'_review_exec'; f regprocedure:='ai_knowledge.read_review_detail_v1(text,text,uuid,bigint)'::regprocedure;
 actor uuid:=gen_random_uuid(); cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); bigmsg uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); closed_id uuid:=gen_random_uuid(); manual_id uuid:=gen_random_uuid(); wrong_source uuid:=gen_random_uuid(); many_id uuid:=gen_random_uuid(); large_id uuid:=gen_random_uuid(); item_id uuid:=gen_random_uuid(); target uuid:=gen_random_uuid(); t timestamptz:='2020-01-02T00:00:00.123456Z'; v bigint:=9007199254740993; result jsonb; before_rows jsonb; after_rows jsonb;
begin
 if not exists(select 1 from pg_roles where rolname=e and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members g join pg_roles p on p.oid=g.member where p.rolname=e) or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(e,n.oid,'USAGE,CREATE')) then raise exception 'STOP: unsafe detail executor'; end if;
 if not exists(select 1 from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid=f and a.rolname=e and p.prosecdef and p.provolatile='s' and 'row_security=on'=any(p.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(p.proconfig) z(x)))) or not has_function_privilege(w,f,'EXECUTE') or exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) g where p.oid=f and g.privilege_type='EXECUTE' and (g.grantee not in (p.proowner,(select oid from pg_roles where rolname=w)) or (g.grantee<>p.proowner and g.is_grantable))) then raise exception 'STOP: detail function grants'; end if;
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(e,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,x.oid,'INSERT,UPDATE,REFERENCES') or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: direct or mutation grants'; end if;
 if exists(select 1 from pg_attribute k join pg_class x on x.oid=k.attrelid join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and k.attnum>0 and not k.attisdropped and has_column_privilege(e,x.oid,k.attnum,'SELECT') is distinct from (case x.relname when 'change_requests' then k.attname in ('client_id','id','conversation_id','source_message_id','status','version','created_at') when 'change_items' then k.attname in ('client_id','id','change_request_id','target_type','target_id','operation','base_revision_no','before_snapshot','proposed_snapshot','proposed_minimum_role','required_approval_role','status') when 'conversation_messages' then k.attname in ('client_id','id','conversation_id','role','intent','content','created_at') else false end)) or has_column_privilege(q,'ai_knowledge.conversation_messages','content','SELECT') or has_any_column_privilege(q,'ai_knowledge.change_items','SELECT') or has_function_privilege(q,f,'EXECUTE') then raise exception 'STOP: detail column allowlist or metadata separation'; end if;
 if (select count(*) from pg_policy p where p.polname='review_detail_read' and p.polcmd='r' and p.polroles=array[(select oid from pg_roles where rolname=e)] and p.polrelid in(to_regclass('ai_knowledge.change_requests'),to_regclass('ai_knowledge.change_items'),to_regclass('ai_knowledge.conversation_messages')))<>3 then raise exception 'STOP: detail select policies'; end if;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_billing.requests)) into before_rows;
 begin
  insert into ai_knowledge.conversations(id,client_id,actor_user_id,mode) values(cv,c,actor,'auto');
  insert into ai_knowledge.conversation_messages(id,client_id,conversation_id,seq,role,content,intent,created_at) values(u,c,cv,1,'user','평일 오전 9시','learning',t),(m,c,cv,2,'user','검토할 원문','review_overflow',t),(a,c,cv,3,'assistant','private assistant reply',null,t),(bigmsg,c,cv,4,'user',repeat('x',65537),'review_overflow',t);
  insert into ai_knowledge.change_requests(id,client_id,conversation_id,source_message_id,proposed_by,status,version,created_at) values(r,c,cv,u,actor,'conflict',v,t),(closed_id,c,cv,u,actor,'approved',1,t),(manual_id,c,null,null,actor,'pending',1,t),(wrong_source,c,cv,a,actor,'draft',1,t),(many_id,c,cv,u,actor,'draft',1,t),(large_id,c,cv,u,actor,'draft',1,t);
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,target_id,operation,base_revision_no,before_snapshot,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(item_id,c,r,'entry',target,'update',2,'{"content":"old"}','{"format":"learning_fact_v3","fact":{"evidence":"평일 오전 9시"},"comparison":{"kind":"update"}}','owner','owner','conflict',gen_random_uuid()),(gen_random_uuid(),c,manual_id,'entry',null,'create',null,null,'{"format":"manual"}','owner','owner','pending',gen_random_uuid()),(gen_random_uuid(),c,closed_id,'entry',null,'create',null,null,'{"format":"closed"}','owner','owner','approved',gen_random_uuid()),(gen_random_uuid(),c,wrong_source,'entry',null,'create',null,null,'{}','owner','owner','draft',gen_random_uuid()),(gen_random_uuid(),c,large_id,'entry',null,'create',null,null,jsonb_build_object('content',repeat('x',196609)),'owner','owner','draft',gen_random_uuid());
  insert into ai_knowledge.change_items(client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) select c,many_id,'entry','create','{}'::jsonb,'owner','owner','draft',gen_random_uuid() from generate_series(1,50);
  result:=ai_knowledge.read_review_detail_v1(c,'proposal',many_id,1);
  if result->>'status' is distinct from 'ok' or jsonb_array_length(result#>'{detail,items}') is distinct from 50 then raise exception 'STOP: 50 complete detail items'; end if;
  insert into ai_knowledge.change_items(client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(c,many_id,'entry','create','{}','owner','owner','draft',gen_random_uuid());
  result:=ai_knowledge.read_review_detail_v1(c,'proposal',r,v);
  if result is distinct from jsonb_build_object('status','ok','detail',jsonb_build_object('kind','proposal','reviewId',r,'conversationId',cv,'reviewStatus','conflict','requestVersion',v::text,'createdAt','2020-01-02T00:00:00.123456Z','source',jsonb_build_object('messageId',u,'intent','learning','content','평일 오전 9시'),'items',jsonb_build_array(jsonb_build_object('itemId',item_id,'targetType','entry','targetId',target,'operation','update','baseRevisionNo',2,'beforeSnapshot','{"content":"old"}'::jsonb,'proposedSnapshot','{"format":"learning_fact_v3","fact":{"evidence":"평일 오전 9시"},"comparison":{"kind":"update"}}'::jsonb,'proposedMinimumRole','owner','requiredApprovalRole','owner','status','conflict')))) then raise exception 'STOP: proposal detail contract'; end if;
  result:=ai_knowledge.read_review_detail_v1(c,'overflow',m,null);
  if result is distinct from jsonb_build_object('status','ok','detail',jsonb_build_object('kind','overflow','reviewId',m,'conversationId',cv,'reviewStatus','review_overflow','requestVersion',null,'createdAt','2020-01-02T00:00:00.123456Z','source',jsonb_build_object('messageId',m,'intent','review_overflow','content','검토할 원문'),'items','[]'::jsonb)) then raise exception 'STOP: overflow detail contract'; end if;
  result:=ai_knowledge.read_review_detail_v1(c,'proposal',manual_id,1);
  if result->>'status' is distinct from 'ok' or result#>'{detail,source}' is distinct from 'null'::jsonb or result#>'{detail,conversationId}' is distinct from 'null'::jsonb or jsonb_array_length(result#>'{detail,items}') is distinct from 1 then raise exception 'STOP: manual source contract'; end if;
  if ai_knowledge.read_review_detail_v1(c,'proposal',r,v-1) is distinct from '{"status":"stale"}'::jsonb or ai_knowledge.read_review_detail_v1(c,'proposal',closed_id,1) is distinct from '{"status":"not_found"}'::jsonb or ai_knowledge.read_review_detail_v1(c,'overflow',u,null) is distinct from '{"status":"not_found"}'::jsonb or ai_knowledge.read_review_detail_v1(c,'overflow',a,null) is distinct from '{"status":"not_found"}'::jsonb or ai_knowledge.read_review_detail_v1(c,'proposal',wrong_source,1) is distinct from '{"status":"invalid"}'::jsonb then raise exception 'STOP: detail source/status/version isolation'; end if;
  if ai_knowledge.read_review_detail_v1(c,'proposal',many_id,1) is distinct from '{"status":"too_large"}'::jsonb or ai_knowledge.read_review_detail_v1(c,'proposal',large_id,1) is distinct from '{"status":"too_large"}'::jsonb or ai_knowledge.read_review_detail_v1(c,'overflow',bigmsg,null) is distinct from '{"status":"too_large"}'::jsonb then raise exception 'STOP: detail size bounds'; end if;
  if ai_knowledge.read_review_detail_v1(c||'_other','proposal',r,v) is distinct from '{"status":"invalid"}'::jsonb or ai_knowledge.read_review_detail_v1(c,'unknown',r,v) is distinct from '{"status":"invalid"}'::jsonb or ai_knowledge.read_review_detail_v1(c,'proposal',r,null) is distinct from '{"status":"invalid"}'::jsonb or ai_knowledge.read_review_detail_v1(c,'proposal',r,0) is distinct from '{"status":"invalid"}'::jsonb or ai_knowledge.read_review_detail_v1(c,'overflow',m,1) is distinct from '{"status":"invalid"}'::jsonb or ai_knowledge.read_review_detail_v1(c,'overflow',null,null) is distinct from '{"status":"invalid"}'::jsonb then raise exception 'STOP: invalid detail request accepted'; end if;
  raise exception 'intentional review detail rollback' using errcode='P0602';
 exception when sqlstate 'P0602' then null;
 end;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_billing.requests)) into after_rows;
 if before_rows is distinct from after_rows or ai_knowledge.read_review_detail_v1(c,'proposal',r,v) is distinct from '{"status":"not_found"}'::jsonb or ai_knowledge.read_review_detail_v1(c,'overflow',m,null) is distinct from '{"status":"not_found"}'::jsonb or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: review detail fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 06B-2A SQL PASS' as result,1 as verified_review_detail_rpc,0 as persistent_fixture_rows;
