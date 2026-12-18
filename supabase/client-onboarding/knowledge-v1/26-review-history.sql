-- STEP 06E-1 | __CLIENT_ID__ | root-server history of decided reviews: approved/rejected proposals and handled overflow markers.
-- Read only: no knowledge, review, marker or billing mutation and no deletion. Install while service requests are idle. Do not rerun after PASS.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_history_exec'; w text:=c||'_conv_write';
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 -- Duplicate-run guard: every object this step creates must be absent.
 if exists(select 1 from pg_roles where rolname=e) or to_regprocedure('ai_knowledge.read_review_history_v1(text,text,timestamptz,uuid,integer)') is not null or to_regprocedure('ai_knowledge.read_review_history_detail_v1(text,text,uuid)') is not null or exists(select 1 from pg_policies where schemaname='ai_knowledge' and policyname='review_history_read') or to_regclass('ai_knowledge.review_history_idx') is not null then raise exception 'STOP: already installed or unexpected state'; end if;
 if not exists(select 1 from pg_roles where rolname=w and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=w) or has_schema_privilege(w,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe existing writer'; end if;
 -- 06D must be installed: history reads the records written by reject/resolve (23) and approve (24, 25).
 if not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.decide_review_v1(text,text,uuid,bigint,uuid,uuid,text)') and p.prosecdef and r.rolname=c||'_decide_exec' and has_function_privilege(w,p.oid,'EXECUTE'))
  or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.approve_review_v2(text,uuid,bigint,uuid,uuid,jsonb)') and p.prosecdef and r.rolname=c||'_approve_exec' and has_function_privilege(w,p.oid,'EXECUTE'))
  or to_regclass('ai_knowledge.review_decision_once_idx') is null or to_regclass('ai_knowledge.review_approval_once_idx') is null then raise exception 'STOP: previous review steps required'; end if;
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: existing writer direct access'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||c,0));
 lock table ai_knowledge.conversation_messages,ai_knowledge.change_requests,ai_knowledge.change_items,ai_knowledge.approval_events,ai_knowledge.audit_events,ai_knowledge.knowledge_entries,ai_knowledge.knowledge_revisions in share row exclusive mode;
 -- Existing review records are read as they are; this step adds a read path only.
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('grant %I to %I',e,current_user);
 execute format('grant usage,create on schema ai_knowledge to %I',e);
 -- Only decided reviews and their records are visible; open proposals stay with the queue and detail executors.
 execute format('create policy review_history_read on ai_knowledge.audit_events for select to %I using(client_id=%L and result=''success'' and ((action in (''review.proposal.approve'',''review.proposal.reject'') and target_type=''change_request'') or (action=''review.overflow.resolve'' and target_type=''conversation_message'')))',e,c);
 execute format('create policy review_history_read on ai_knowledge.change_requests for select to %I using(client_id=%L and status in (''approved'',''rejected''))',e,c);
 execute format('create policy review_history_read on ai_knowledge.change_items for select to %I using(client_id=%L and status in (''approved'',''rejected''))',e,c);
 execute format('create policy review_history_read on ai_knowledge.approval_events for select to %I using(client_id=%L and decision in (''approve'',''reject'') and effective_role=''platform_admin'')',e,c);
 execute format('create policy review_history_read on ai_knowledge.conversation_messages for select to %I using(client_id=%L and role=''user'' and (intent=''review_overflow'' or exists(select 1 from ai_knowledge.change_requests r where r.client_id=conversation_messages.client_id and r.conversation_id=conversation_messages.conversation_id and r.source_message_id=conversation_messages.id and r.status in (''approved'',''rejected''))))',e,c);
 execute format('create policy review_history_read on ai_knowledge.knowledge_entries for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_history_read on ai_knowledge.knowledge_revisions for select to %I using(client_id=%L)',e,c);
end; $$;
grant select(client_id,id,actor_user_id,action,target_type,target_id,result,metadata,created_at) on ai_knowledge.audit_events to __CLIENT_ID___history_exec;
grant select(client_id,id,conversation_id,source_message_id,status,version,created_at,updated_at) on ai_knowledge.change_requests to __CLIENT_ID___history_exec;
grant select(client_id,id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,status) on ai_knowledge.change_items to __CLIENT_ID___history_exec;
grant select(client_id,change_item_id,actor_user_id,decision,effective_role,reason,result_revision_no,created_at) on ai_knowledge.approval_events to __CLIENT_ID___history_exec;
grant select(client_id,id,conversation_id,role,intent,content,created_at) on ai_knowledge.conversation_messages to __CLIENT_ID___history_exec;
grant select(client_id,id,current_revision_no,status) on ai_knowledge.knowledge_entries to __CLIENT_ID___history_exec;
grant select(client_id,entry_id,revision_no,title,content,minimum_role,source_message_id,approved_by,approved_at) on ai_knowledge.knowledge_revisions to __CLIENT_ID___history_exec;
create index review_history_idx on ai_knowledge.audit_events(client_id,created_at desc,id desc) where result='success' and action in ('review.proposal.approve','review.proposal.reject','review.overflow.resolve');
-- A trusted server must authorize platform root before invoking. No caller-supplied role, actor or status.
-- One row per decision record, newest first (keyset on decision time and record ID). No raw text in the list.
create function ai_knowledge.read_review_history_v1(p_client text,p_kind text,p_after_at timestamptz,p_after_id uuid,p_limit integer)
returns table(event_id uuid,review_id uuid,conversation_id uuid,review_result text,review_status text,actor_user_id uuid,decided_at timestamptz,item_count integer)
language plpgsql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
begin
 if p_client is distinct from '__CLIENT_ID__' or p_kind is null or p_kind not in ('proposal','overflow') or p_limit is null or p_limit not between 1 and 50 or (p_after_at is null)<>(p_after_id is null) or (p_after_at is not null and not isfinite(p_after_at)) then return; end if;
 if p_kind='proposal' then
  return query select a.id,r.id,r.conversation_id,case a.action when 'review.proposal.approve' then 'approved' else 'rejected' end,r.status,a.actor_user_id,a.created_at,
   (select count(*)::integer from (select 1 from ai_knowledge.change_items i where i.client_id=r.client_id and i.change_request_id=r.id limit 51) bounded)
   from ai_knowledge.audit_events a join ai_knowledge.change_requests r on r.client_id=a.client_id and r.id=(case when a.target_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then a.target_id::uuid end)
   where a.client_id=p_client and a.result='success' and a.target_type='change_request' and a.action in ('review.proposal.approve','review.proposal.reject') and (p_after_at is null or (a.created_at,a.id)<(p_after_at,p_after_id))
   order by a.created_at desc,a.id desc limit p_limit;
 else
  return query select a.id,m.id,m.conversation_id,'resolved'::text,m.intent,a.actor_user_id,a.created_at,null::integer
   from ai_knowledge.audit_events a join ai_knowledge.conversation_messages m on m.client_id=a.client_id and m.id=(case when a.target_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then a.target_id::uuid end) and m.role='user' and m.intent='review_overflow'
   where a.client_id=p_client and a.result='success' and a.target_type='conversation_message' and a.action='review.overflow.resolve' and (p_after_at is null or (a.created_at,a.id)<(p_after_at,p_after_id))
   order by a.created_at desc,a.id desc limit p_limit;
 end if;
end; $$;
revoke all on function ai_knowledge.read_review_history_v1(text,text,timestamptz,uuid,integer) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.read_review_history_v1(text,text,timestamptz,uuid,integer) owner to __CLIENT_ID___history_exec;
grant execute on function ai_knowledge.read_review_history_v1(text,text,timestamptz,uuid,integer) to __CLIENT_ID___conv_write;
-- Decided proposal: stored proposal, decision record per item and, for approvals, the knowledge revision it produced
-- with the revision before it. The approved revision is identified by the approval itself (entry ID for new entries,
-- compared entries for updates, same revision number, approver, approval time and source); never by text.
-- The current pointer is point-in-time display data, not authorization.
create function ai_knowledge.read_review_history_detail_v1(p_client text,p_kind text,p_review_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare a record; r record; m record; i record; ev record; v record; b record; q record; n bigint; item_bytes bigint; items jsonb:='[]'::jsonb; source jsonb:=null; result jsonb; outcome jsonb; before jsonb; summary jsonb:=null;
 reason text; reasons integer:=0; cands uuid[]; rev integer; decision text; event_decision text;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_kind is null or p_kind not in ('proposal','overflow') or p_review_id is null then return '{"status":"invalid"}'::jsonb; end if;
 if p_kind='overflow' then
  select x.actor_user_id,x.created_at into a from ai_knowledge.audit_events x where x.client_id=p_client and x.result='success' and x.action='review.overflow.resolve' and x.target_type='conversation_message' and x.target_id=p_review_id::text;
  if not found then return '{"status":"not_found"}'::jsonb; end if;
  select x.id,x.conversation_id,x.intent,x.content,x.created_at into m from ai_knowledge.conversation_messages x where x.client_id=p_client and x.id=p_review_id and x.role='user' and x.intent='review_overflow';
  if not found then return '{"status":"invalid"}'::jsonb; end if;
  if octet_length(m.content)>65536 then return '{"status":"too_large"}'::jsonb; end if;
  if a.actor_user_id is null or not isfinite(a.created_at) or not isfinite(m.created_at) or least(a.created_at,m.created_at)<'1000-01-01T00:00:00Z'::timestamptz or greatest(a.created_at,m.created_at)>='10000-01-01T00:00:00Z'::timestamptz then return '{"status":"invalid"}'::jsonb; end if;
  result:=jsonb_build_object('status','ok','history',jsonb_build_object('kind','overflow','reviewId',p_review_id,'conversationId',m.conversation_id,'result','resolved','requestVersion',null,
   'createdAt',to_char(m.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'decidedAt',to_char(a.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'actorUserId',a.actor_user_id,
   'source',jsonb_build_object('messageId',m.id,'intent',m.intent,'content',m.content),'reason',null,'summary',null,'items','[]'::jsonb));
 else
  select count(*) into n from ai_knowledge.audit_events x where x.client_id=p_client and x.result='success' and x.target_type='change_request' and x.action in ('review.proposal.approve','review.proposal.reject') and x.target_id=p_review_id::text;
  if n=0 then return '{"status":"not_found"}'::jsonb; end if;
  if n>1 then return '{"status":"invalid"}'::jsonb; end if;
  select x.action,x.actor_user_id,x.created_at,x.metadata into a from ai_knowledge.audit_events x where x.client_id=p_client and x.result='success' and x.target_type='change_request' and x.action in ('review.proposal.approve','review.proposal.reject') and x.target_id=p_review_id::text;
  decision:=case a.action when 'review.proposal.approve' then 'approved' else 'rejected' end;
  event_decision:=case a.action when 'review.proposal.approve' then 'approve' else 'reject' end;
  select x.id,x.conversation_id,x.source_message_id,x.status,x.version,x.created_at,x.updated_at into r from ai_knowledge.change_requests x where x.client_id=p_client and x.id=p_review_id;
  if not found or r.status is distinct from decision or a.actor_user_id is null then return '{"status":"invalid"}'::jsonb; end if;
  if not isfinite(a.created_at) or not isfinite(r.created_at) or least(a.created_at,r.created_at)<'1000-01-01T00:00:00Z'::timestamptz or greatest(a.created_at,r.created_at)>='10000-01-01T00:00:00Z'::timestamptz then return '{"status":"invalid"}'::jsonb; end if;
  if r.source_message_id is not null then
   select x.id,x.intent,x.content into m from ai_knowledge.conversation_messages x where x.client_id=p_client and x.conversation_id=r.conversation_id and x.id=r.source_message_id and x.role='user' and x.intent<>'review_overflow';
   if not found then return '{"status":"invalid"}'::jsonb; end if;
   if octet_length(m.content)>65536 then return '{"status":"too_large"}'::jsonb; end if;
   source:=jsonb_build_object('messageId',m.id,'intent',m.intent,'content',m.content);
  end if;
  -- Look ahead before constructing JSON. No truncated history can masquerade as a complete decision.
  select count(*) into n from (select 1 from ai_knowledge.change_items x where x.client_id=p_client and x.change_request_id=p_review_id limit 51) bounded;
  if n>50 then return '{"status":"too_large"}'::jsonb; end if;
  if n=0 then return '{"status":"invalid"}'::jsonb; end if;
  select sum(octet_length(x.proposed_snapshot::text)::bigint) into item_bytes from ai_knowledge.change_items x where x.client_id=p_client and x.change_request_id=p_review_id;
  if item_bytes is null or item_bytes>196608 then return '{"status":"too_large"}'::jsonb; end if;
  for i in select x.id,x.target_type,x.operation,x.proposed_snapshot,x.proposed_minimum_role,x.status from ai_knowledge.change_items x where x.client_id=p_client and x.change_request_id=p_review_id order by x.id loop
   if i.status is distinct from decision then return '{"status":"invalid"}'::jsonb; end if;
   select count(*) into n from ai_knowledge.approval_events x where x.client_id=p_client and x.change_item_id=i.id;
   if n<>1 then return '{"status":"invalid"}'::jsonb; end if;
   select x.decision,x.actor_user_id,x.reason,x.result_revision_no,x.created_at into ev from ai_knowledge.approval_events x where x.client_id=p_client and x.change_item_id=i.id;
   if ev.decision is distinct from event_decision or ev.actor_user_id is distinct from a.actor_user_id or not isfinite(ev.created_at) or ev.created_at<'1000-01-01T00:00:00Z'::timestamptz or ev.created_at>='10000-01-01T00:00:00Z'::timestamptz then return '{"status":"invalid"}'::jsonb; end if;
   outcome:=null;
   if decision='rejected' then
    if ev.result_revision_no is not null then return '{"status":"invalid"}'::jsonb; end if;
    -- One reason per decision, stored on every item.
    if reasons=0 then reason:=ev.reason; elsif reason is distinct from ev.reason then return '{"status":"invalid"}'::jsonb; end if;
    reasons:=reasons+1;
   else
    rev:=ev.result_revision_no;
    if rev is null or rev<1 or ev.reason is not null then return '{"status":"invalid"}'::jsonb; end if;
    if rev=1 then cands:=array[md5('review-approve-entry:v1:'||i.id::text)::uuid];
    else
     select coalesce(array_agg(distinct t.value->>'entryId'),'{}')::uuid[] into cands from jsonb_array_elements(case when jsonb_typeof(i.proposed_snapshot#>'{comparison,targets}')='array' then i.proposed_snapshot#>'{comparison,targets}' else '[]'::jsonb end) t
      where jsonb_typeof(t.value)='object' and jsonb_typeof(t.value->'entryId')='string' and t.value->>'entryId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    end if;
    select coalesce(array_agg(x.entry_id),'{}') into cands from ai_knowledge.knowledge_revisions x where x.client_id=p_client and x.entry_id=any(cands) and x.revision_no=rev and x.approved_by=a.actor_user_id and x.approved_at=r.updated_at and x.source_message_id is not distinct from r.source_message_id;
    if cardinality(cands)=1 then
     select x.title,x.content,x.minimum_role,x.approved_at into v from ai_knowledge.knowledge_revisions x where x.client_id=p_client and x.entry_id=cands[1] and x.revision_no=rev;
     select x.current_revision_no,x.status into q from ai_knowledge.knowledge_entries x where x.client_id=p_client and x.id=cands[1];
     if not found or not isfinite(v.approved_at) or v.approved_at<'1000-01-01T00:00:00Z'::timestamptz or v.approved_at>='10000-01-01T00:00:00Z'::timestamptz then return '{"status":"invalid"}'::jsonb; end if;
     before:=null;
     if rev>1 then
      select x.title,x.content,x.minimum_role into b from ai_knowledge.knowledge_revisions x where x.client_id=p_client and x.entry_id=cands[1] and x.revision_no=rev-1;
      if found then before:=jsonb_build_object('revisionNo',rev-1,'title',b.title,'content',b.content,'minimumRole',b.minimum_role); end if;
     end if;
     outcome:=jsonb_build_object('state','resolved','entryId',cands[1],'revisionNo',rev,'title',v.title,'content',v.content,'minimumRole',v.minimum_role,
      'approvedAt',to_char(v.approved_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'before',before,'currentRevisionNo',q.current_revision_no,'entryStatus',q.status);
    else
     outcome:=jsonb_build_object('state',case when cardinality(cands)=0 then 'missing' else 'ambiguous' end,'revisionNo',rev);
    end if;
   end if;
   items:=items||jsonb_build_array(jsonb_build_object('itemId',i.id,'targetType',i.target_type,'operation',i.operation,'proposedSnapshot',i.proposed_snapshot,'proposedMinimumRole',i.proposed_minimum_role,'status',i.status,
    'decidedAt',to_char(ev.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'result',outcome));
  end loop;
  -- Counts and flags only from the audit record; never text.
  if decision='approved' then
   summary:=jsonb_build_object('edited',case when jsonb_typeof(a.metadata->'edited')='number' then a.metadata->'edited' end,'selfApproval',case when jsonb_typeof(a.metadata->'selfApproval')='boolean' then a.metadata->'selfApproval' end,
    'categoriesCreated',case when jsonb_typeof(a.metadata->'categoriesCreated')='number' then a.metadata->'categoriesCreated' end);
  end if;
  result:=jsonb_build_object('status','ok','history',jsonb_build_object('kind','proposal','reviewId',p_review_id,'conversationId',r.conversation_id,'result',decision,'requestVersion',r.version::text,
   'createdAt',to_char(r.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'decidedAt',to_char(a.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'actorUserId',a.actor_user_id,
   'source',source,'reason',reason,'summary',summary,'items',items));
 end if;
 if octet_length(result::text)>262144 then return '{"status":"too_large"}'::jsonb; end if;
 return result;
end; $$;
revoke all on function ai_knowledge.read_review_history_detail_v1(text,text,uuid) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.read_review_history_detail_v1(text,text,uuid) owner to __CLIENT_ID___history_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___history_exec;
grant execute on function ai_knowledge.read_review_history_detail_v1(text,text,uuid) to __CLIENT_ID___conv_write;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_history_exec'; w text:=c||'_conv_write';
 f1 regprocedure:='ai_knowledge.read_review_history_v1(text,text,timestamptz,uuid,integer)'::regprocedure; f2 regprocedure:='ai_knowledge.read_review_history_detail_v1(text,text,uuid)'::regprocedure;
 actor uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); m1 uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid(); ec uuid:=gen_random_uuid(); e1 uuid:=gen_random_uuid();
 ra uuid:=gen_random_uuid(); rb uuid:=gen_random_uuid(); rc uuid:=gen_random_uuid(); rd uuid:=gen_random_uuid(); a1 uuid:=gen_random_uuid(); b1 uuid:=gen_random_uuid(); c1 uuid:=gen_random_uuid(); c2 uuid:=gen_random_uuid(); d1 uuid:=gen_random_uuid();
 tok constant text:=' #'||replace(gen_random_uuid()::text,'-',''); oldcat jsonb; t0 timestamptz:='2020-01-01T00:00:00Z'; t1 timestamptz:='2020-01-02T00:00:00Z'; before_rows jsonb; after_rows jsonb; h jsonb; it jsonb; ids uuid[]; first_at timestamptz; first_id uuid;
begin
 if has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_roles where rolname=e and (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname=e) or exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(e,n.oid,'USAGE,CREATE')) then raise exception 'STOP: unsafe history executor'; end if;
 if (select count(*) from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid in (f1,f2) and a.rolname=e and p.prosecdef and p.provolatile='s' and 'row_security=on'=any(p.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(p.proconfig) z(x))) and has_function_privilege(w,p.oid,'EXECUTE'))<>2
  or exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid in (f1,f2) and a.privilege_type='EXECUTE' and (a.grantee not in (p.proowner,(select oid from pg_roles where rolname=w)) or (a.grantee<>p.proowner and a.is_grantable))) then raise exception 'STOP: history function grants'; end if;
 -- Exact read-only column sets; nothing else in the tenant schema and no billing or platform access.
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (has_table_privilege(e,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,x.oid,'INSERT,UPDATE,REFERENCES') or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
  or exists(select 1 from pg_attribute k join pg_class x on x.oid=k.attrelid join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and k.attnum>0 and not k.attisdropped and has_column_privilege(e,x.oid,k.attnum,'SELECT') is distinct from (case x.relname
    when 'audit_events' then k.attname in ('client_id','id','actor_user_id','action','target_type','target_id','result','metadata','created_at')
    when 'change_requests' then k.attname in ('client_id','id','conversation_id','source_message_id','status','version','created_at','updated_at')
    when 'change_items' then k.attname in ('client_id','id','change_request_id','target_type','operation','proposed_snapshot','proposed_minimum_role','status')
    when 'approval_events' then k.attname in ('client_id','change_item_id','actor_user_id','decision','effective_role','reason','result_revision_no','created_at')
    when 'conversation_messages' then k.attname in ('client_id','id','conversation_id','role','intent','content','created_at')
    when 'knowledge_entries' then k.attname in ('client_id','id','current_revision_no','status')
    when 'knowledge_revisions' then k.attname in ('client_id','entry_id','revision_no','title','content','minimum_role','source_message_id','approved_by','approved_at')
    else false end))
  or (select count(*) from pg_policy p where p.polroles=array[(select oid from pg_roles where rolname=e)])<>7
  or (select count(*) from pg_policy p where p.polname='review_history_read' and p.polcmd='r' and p.polroles=array[(select oid from pg_roles where rolname=e)])<>7 then raise exception 'STOP: history executor grants'; end if;
 -- Other review executors keep their own functions only.
 if exists(select 1 from pg_roles a cross join unnest(array[f1,f2]) z(f) where a.rolname in (c||'_review_exec',c||'_detail_exec',c||'_compare_exec',c||'_decide_exec',c||'_approve_exec',c||'_conv_exec') and has_function_privilege(a.oid,z.f,'EXECUTE')) then raise exception 'STOP: history function shared'; end if;
 if not exists(select 1 from pg_index where indexrelid=to_regclass('ai_knowledge.review_history_idx') and indisvalid and indisready) then raise exception 'STOP: history index'; end if;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_knowledge.audit_events),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.category_revisions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_billing.requests)) into before_rows;
 begin
  -- Privileged synthetic fixture decided through the real 06D functions, rolled back below.
  -- Every name and text carries a random token so existing approved knowledge can never collide with it.
  insert into ai_knowledge.conversations(id,client_id,actor_user_id,mode) values(cv,c,other,'auto');
  insert into ai_knowledge.conversation_messages(id,client_id,conversation_id,seq,role,content,intent,created_at) values(u,c,cv,1,'user','verification source','learning',t1),(m1,c,cv,2,'user','verification overflow','review_overflow',t1),(m2,c,cv,3,'user','verification open overflow','review_overflow',t1);
  insert into ai_knowledge.categories(id,client_id,key,status) values(ec,c,'verification-hours'||tok,'draft');
  insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(c,ec,1,'진료 안내'||tok,'public',other,t0);
  update ai_knowledge.categories set current_revision_no=1,status='active' where id=ec;
  insert into ai_knowledge.knowledge_entries(id,client_id,category_id,status) values(e1,c,ec,'draft');
  insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,e1,1,'진료 안내'||tok,'평일 오전 9시 진료'||tok,'public',other,t0);
  update ai_knowledge.knowledge_entries set current_revision_no=1,status='active' where id=e1;
  oldcat:=jsonb_build_object('category_id',ec,'new_category_name',null,'base_revision_no',1);
  insert into ai_knowledge.change_requests(id,client_id,conversation_id,source_message_id,proposed_by,status,version,created_at) values(ra,c,cv,u,other,'draft',1,t1),(rb,c,cv,u,other,'draft',1,t1),(rc,c,cv,u,other,'pending',2,t1),(rd,c,cv,u,other,'draft',1,t1);
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key)
   select q.id,c,q.req,'entry','create',jsonb_build_object('format','learning_fact_v3','intent','learning','category',q.cat,'fact',jsonb_build_object('evidence',q.ev,'suggested_minimum_role','public','uncertain',false),'comparison',jsonb_build_object('kind',q.kind,'targets',q.tg,'exactDuplicateIds','[]'::jsonb,'normalizedDuplicateIds','[]'::jsonb,'snapshotFingerprint',repeat('a',64)),'attributes','[]'::jsonb),'public','owner',q.st,q.id
   from (values (a1,ra,jsonb_build_object('category_id',null,'new_category_name','주차 안내'||tok,'base_revision_no',null),'주차 가능'||tok,'new','[]'::jsonb,'draft'),
    (b1,rb,oldcat,'평일 오전 10시 진료'||tok,'update',jsonb_build_array(jsonb_build_object('entryId',e1,'baseRevisionNo',1)),'draft'),
    (c1,rc,oldcat,'일요일 휴진'||tok,'new','[]'::jsonb,'pending'),(c2,rc,oldcat,'토요일 오후 휴진'||tok,'new','[]'::jsonb,'pending'),
    (d1,rd,oldcat,'공휴일 휴진'||tok,'new','[]'::jsonb,'draft')) q(id,req,cat,ev,kind,tg,st);
  -- Decide through the installed functions: approve (new entry), approve with edit (update), reject with reason, resolve overflow.
  if ai_knowledge.approve_review_v2(c,ra,1,actor,gen_random_uuid(),jsonb_build_array(jsonb_build_object('itemId',a1,'minimumRole','staff')))->>'result' is distinct from 'approved'
   or ai_knowledge.approve_review_v2(c,rb,1,actor,gen_random_uuid(),jsonb_build_array(jsonb_build_object('itemId',b1,'minimumRole','public','edit',jsonb_build_object('content','평일 오전 10시부터 진료'||tok,'action','update','target',jsonb_build_object('entryId',e1,'revisionNo',1),'categoryName',null))))->>'result' is distinct from 'approved'
   or ai_knowledge.decide_review_v1(c,'proposal',rc,2,actor,gen_random_uuid(),'근거 부족')->>'result' is distinct from 'rejected'
   or ai_knowledge.decide_review_v1(c,'overflow',m1,null,actor,gen_random_uuid(),null)->>'result' is distinct from 'resolved' then raise exception 'STOP: history fixture decisions'; end if;
  -- List: decided proposals only (open rd excluded), kinds separate, keyset paging, invalid input empty.
  -- Existing decisions may be present; the fixture's decisions are the newest, so checks are relative to its own IDs.
  if (select count(*) from ai_knowledge.read_review_history_v1(c,'proposal',null,null,50) q where q.review_id in (ra,rb,rc))<>3 or exists(select 1 from ai_knowledge.read_review_history_v1(c,'proposal',null,null,50) q where q.review_id in (rd,m1,m2))
   or (select count(*) from ai_knowledge.read_review_history_v1(c,'overflow',null,null,50) q where q.review_id=m1)<>1 or exists(select 1 from ai_knowledge.read_review_history_v1(c,'overflow',null,null,50) q where q.review_id in (m2,ra,rb,rc)) then raise exception 'STOP: history kind/status isolation'; end if;
  select array_agg(q.review_id order by q.decided_at desc,q.event_id desc) into ids from ai_knowledge.read_review_history_v1(c,'proposal',null,null,3) q;
  if ids is distinct from (select array_agg(q.review_id) from ai_knowledge.read_review_history_v1(c,'proposal',null,null,3) q) or not (ids @> array[ra,rb,rc]) then raise exception 'STOP: history order'; end if;
  select q.decided_at,q.event_id into first_at,first_id from ai_knowledge.read_review_history_v1(c,'proposal',null,null,1) q;
  if (select array_agg(q.review_id) from ai_knowledge.read_review_history_v1(c,'proposal',first_at,first_id,2) q) is distinct from ids[2:3] then raise exception 'STOP: history keyset'; end if;
  if not exists(select 1 from ai_knowledge.read_review_history_v1(c,'proposal',null,null,50) q where q.review_id=rc and q.review_result='rejected' and q.review_status='rejected' and q.item_count=2 and q.actor_user_id=actor and q.conversation_id=cv)
   or not exists(select 1 from ai_knowledge.read_review_history_v1(c,'proposal',null,null,50) q where q.review_id=ra and q.review_result='approved' and q.review_status='approved' and q.item_count=1)
   or not exists(select 1 from ai_knowledge.read_review_history_v1(c,'overflow',null,null,50) q where q.review_id=m1 and q.review_result='resolved' and q.review_status='review_overflow' and q.item_count is null and q.actor_user_id=actor) then raise exception 'STOP: history metadata contract'; end if;
  if exists(select 1 from ai_knowledge.read_review_history_v1(c||'_other','proposal',null,null,50)) or exists(select 1 from ai_knowledge.read_review_history_v1(c,'unknown',null,null,50)) or exists(select 1 from ai_knowledge.read_review_history_v1(c,null,null,null,50)) or exists(select 1 from ai_knowledge.read_review_history_v1(c,'proposal',t1,null,50)) or exists(select 1 from ai_knowledge.read_review_history_v1(c,'proposal',null,ra,50)) or exists(select 1 from ai_knowledge.read_review_history_v1(c,'proposal','infinity'::timestamptz,ra,50)) or exists(select 1 from ai_knowledge.read_review_history_v1(c,'proposal',null,null,51)) or exists(select 1 from ai_knowledge.read_review_history_v1(c,'overflow',null,null,0)) then raise exception 'STOP: invalid history query accepted'; end if;
  -- Detail: new entry, edited update with the revision before it, reject reason, overflow text.
  h:=ai_knowledge.read_review_history_detail_v1(c,'proposal',ra)->'history'; it:=h->'items'->0;
  if h->>'result' is distinct from 'approved' or h->>'requestVersion' is distinct from '2' or h#>>'{source,content}' is distinct from 'verification source' or jsonb_array_length(h->'items')<>1 or h->'reason' is distinct from 'null'::jsonb or h#>'{summary,edited}' is distinct from '0'::jsonb or h#>'{summary,selfApproval}' is distinct from 'false'::jsonb or h#>'{summary,categoriesCreated}' is distinct from '1'::jsonb
   or it#>>'{result,state}' is distinct from 'resolved' or it#>>'{result,entryId}' is distinct from md5('review-approve-entry:v1:'||a1::text)::uuid::text or it#>'{result,revisionNo}' is distinct from '1'::jsonb or it#>>'{result,content}' is distinct from '주차 가능'||tok or it#>>'{result,minimumRole}' is distinct from 'staff' or it#>'{result,before}' is distinct from 'null'::jsonb or it#>'{result,currentRevisionNo}' is distinct from '1'::jsonb or it#>>'{result,entryStatus}' is distinct from 'active' or it#>>'{proposedSnapshot,fact,evidence}' is distinct from '주차 가능'||tok then raise exception 'STOP: history approved detail (%)',h; end if;
  h:=ai_knowledge.read_review_history_detail_v1(c,'proposal',rb)->'history'; it:=h->'items'->0;
  if h#>'{summary,edited}' is distinct from '1'::jsonb or it#>>'{result,state}' is distinct from 'resolved' or it#>>'{result,entryId}' is distinct from e1::text or it#>'{result,revisionNo}' is distinct from '2'::jsonb or it#>>'{result,content}' is distinct from '평일 오전 10시부터 진료'||tok or it#>>'{result,title}' is distinct from '진료 안내'||tok
   or it#>'{result,before,revisionNo}' is distinct from '1'::jsonb or it#>>'{result,before,content}' is distinct from '평일 오전 9시 진료'||tok or it#>>'{proposedSnapshot,fact,evidence}' is distinct from '평일 오전 10시 진료'||tok then raise exception 'STOP: history edited update detail (%)',h; end if;
  h:=ai_knowledge.read_review_history_detail_v1(c,'proposal',rc)->'history';
  if h->>'result' is distinct from 'rejected' or h->>'reason' is distinct from '근거 부족' or h->'summary' is distinct from 'null'::jsonb or h->>'requestVersion' is distinct from '3' or jsonb_array_length(h->'items')<>2 or exists(select 1 from jsonb_array_elements(h->'items') x where x.value->'result' is distinct from 'null'::jsonb or x.value->>'status' is distinct from 'rejected') or h->>'actorUserId' is distinct from actor::text then raise exception 'STOP: history rejected detail (%)',h; end if;
  h:=ai_knowledge.read_review_history_detail_v1(c,'overflow',m1)->'history';
  if h->>'result' is distinct from 'resolved' or h#>>'{source,content}' is distinct from 'verification overflow' or h->'items' is distinct from '[]'::jsonb or h->'requestVersion' is distinct from 'null'::jsonb then raise exception 'STOP: history overflow detail (%)',h; end if;
  -- A later revision is reported as point-in-time current pointer, not hidden.
  insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,e1,3,'진료 안내'||tok,'평일 오전 11시 진료'||tok,'public',other,clock_timestamp());
  update ai_knowledge.knowledge_entries set current_revision_no=3 where id=e1;
  if ai_knowledge.read_review_history_detail_v1(c,'proposal',rb)#>'{history,items,0,result,currentRevisionNo}' is distinct from '3'::jsonb then raise exception 'STOP: history current pointer'; end if;
  -- Open, unknown, wrong-kind and invalid requests reveal nothing.
  if ai_knowledge.read_review_history_detail_v1(c,'proposal',rd) is distinct from '{"status":"not_found"}'::jsonb or ai_knowledge.read_review_history_detail_v1(c,'overflow',m2) is distinct from '{"status":"not_found"}'::jsonb or ai_knowledge.read_review_history_detail_v1(c,'proposal',m1) is distinct from '{"status":"not_found"}'::jsonb or ai_knowledge.read_review_history_detail_v1(c,'overflow',ra) is distinct from '{"status":"not_found"}'::jsonb
   or ai_knowledge.read_review_history_detail_v1(c,'proposal',gen_random_uuid()) is distinct from '{"status":"not_found"}'::jsonb or ai_knowledge.read_review_history_detail_v1(c||'_other','proposal',ra) is distinct from '{"status":"invalid"}'::jsonb or ai_knowledge.read_review_history_detail_v1(c,'other',ra) is distinct from '{"status":"invalid"}'::jsonb or ai_knowledge.read_review_history_detail_v1(c,'proposal',null) is distinct from '{"status":"invalid"}'::jsonb then raise exception 'STOP: invalid history detail accepted'; end if;
  raise exception 'intentional review history rollback' using errcode='P0614';
 exception when sqlstate 'P0614' then null;
 end;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_knowledge.audit_events),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.category_revisions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_billing.requests)) into after_rows;
 if before_rows is distinct from after_rows or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: history fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 06E-1 SQL PASS' as result,2 as verified_history_rpcs,7 as history_policies,0 as persistent_fixture_rows;
