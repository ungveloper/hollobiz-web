-- STEP 06D-2 | __CLIENT_ID__ | root-server approval of open learning_fact_v3 proposals into approved knowledge.
-- Adds one NOLOGIN executor and one function. No deletion, no attribute/relation writes. Do not rerun after PASS.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_approve_exec'; w text:=c||'_conv_write'; d text:=c||'_decide_exec';
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 -- Duplicate-run guard: every object this step creates must be absent.
 if exists(select 1 from pg_roles where rolname=e) or to_regprocedure('ai_knowledge.approve_review_v1(text,uuid,bigint,uuid,uuid,jsonb)') is not null or exists(select 1 from pg_policies where schemaname='ai_knowledge' and policyname like 'review\_approval\_%') or to_regclass('ai_knowledge.review_approval_once_idx') is not null then raise exception 'STOP: already installed or unexpected state'; end if;
 if not exists(select 1 from pg_roles where rolname=w and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=w) or has_schema_privilege(w,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe existing writer'; end if;
 -- 06D-1 must be installed: the reject path and its one-decision index stay as they are.
 if not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.decide_review_v1(text,text,uuid,bigint,uuid,uuid,text)') and p.prosecdef and r.rolname=d and has_function_privilege(w,p.oid,'EXECUTE')) or to_regclass('ai_knowledge.review_decision_once_idx') is null or to_regprocedure('ai_knowledge.read_review_queue_v2(text,text,timestamptz,uuid,integer)') is null then raise exception 'STOP: previous review steps required'; end if;
 -- Index helpers the executor must be able to run when it writes items and revisions: pure, invoker functions only.
 if (select count(*) from pg_proc p where p.oid in (to_regprocedure('ai_knowledge.learning_scope_keys_v1(jsonb)'),to_regprocedure('ai_knowledge.learning_search_tokens_v1(text,boolean)')) and not p.prosecdef and p.provolatile='i')<>2 or to_regclass('ai_knowledge.learning_identity_revision_idx') is null or to_regclass('ai_knowledge.learning_search_gin_idx') is null then raise exception 'STOP: expected index helpers missing'; end if;
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: existing writer direct access'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||c,0));
 lock table ai_knowledge.change_requests,ai_knowledge.change_items,ai_knowledge.approval_events,ai_knowledge.audit_events,ai_knowledge.categories,ai_knowledge.category_revisions,ai_knowledge.knowledge_entries,ai_knowledge.knowledge_revisions in share row exclusive mode;
 if exists(select 1 from ai_knowledge.audit_events where action='review.proposal.approve') or exists(select 1 from ai_knowledge.approval_events where decision='approve') then raise exception 'STOP: unexpected approval records'; end if;
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('grant %I to %I',e,current_user);
 execute format('grant usage,create on schema ai_knowledge to %I',e);
 -- Rows the executor updates must stay visible to its own SELECT policy, so reads are tenant-wide with narrow columns.
 execute format('create policy review_approval_read on ai_knowledge.change_requests for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_approval_update on ai_knowledge.change_requests for update to %I using(client_id=%L and status in (''draft'',''pending'',''conflict'')) with check(client_id=%L and status=''approved'')',e,c,c);
 execute format('create policy review_approval_read on ai_knowledge.change_items for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_approval_update on ai_knowledge.change_items for update to %I using(client_id=%L and status in (''draft'',''pending'',''conflict'')) with check(client_id=%L and status=''approved'')',e,c,c);
 execute format('create policy review_approval_read on ai_knowledge.categories for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_approval_insert on ai_knowledge.categories for insert to %I with check(client_id=%L and status=''draft'' and current_revision_no is null and parent_id is null and key like ''learned:%%'')',e,c);
 execute format('create policy review_approval_update on ai_knowledge.categories for update to %I using(client_id=%L and status=''draft'' and current_revision_no is null) with check(client_id=%L and status=''active'' and current_revision_no=1 and parent_id is null)',e,c,c);
 execute format('create policy review_approval_read on ai_knowledge.category_revisions for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_approval_insert on ai_knowledge.category_revisions for insert to %I with check(client_id=%L and revision_no=1 and approved_at is not null)',e,c);
 execute format('create policy review_approval_read on ai_knowledge.knowledge_entries for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_approval_insert on ai_knowledge.knowledge_entries for insert to %I with check(client_id=%L and status=''draft'' and current_revision_no is null)',e,c);
 execute format('create policy review_approval_update on ai_knowledge.knowledge_entries for update to %I using(client_id=%L and status in (''draft'',''active'')) with check(client_id=%L and status=''active'' and current_revision_no is not null)',e,c,c);
 execute format('create policy review_approval_read on ai_knowledge.knowledge_revisions for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_approval_insert on ai_knowledge.knowledge_revisions for insert to %I with check(client_id=%L and attributes=''{}''::jsonb and approved_at is not null)',e,c);
 execute format('create policy review_approval_insert on ai_knowledge.approval_events for insert to %I with check(client_id=%L and decision=''approve'' and effective_role=''platform_admin'' and reason is null and result_revision_no is not null)',e,c);
 execute format('create policy review_approval_read on ai_knowledge.audit_events for select to %I using(client_id=%L and action in (''review.proposal.approve'',''review.proposal.reject''))',e,c);
 execute format('create policy review_approval_insert on ai_knowledge.audit_events for insert to %I with check(client_id=%L and actor_user_id is not null and result=''success'' and action=''review.proposal.approve'' and target_type=''change_request'')',e,c);
end; $$;
grant select(client_id,id,status,version,created_at,proposed_by,source_message_id) on ai_knowledge.change_requests to __CLIENT_ID___approve_exec;
grant update(status,version,updated_at) on ai_knowledge.change_requests to __CLIENT_ID___approve_exec;
grant select(client_id,id,change_request_id,target_type,target_id,operation,base_revision_no,before_snapshot,proposed_snapshot,status) on ai_knowledge.change_items to __CLIENT_ID___approve_exec;
grant update(status) on ai_knowledge.change_items to __CLIENT_ID___approve_exec;
grant select(client_id,id,parent_id,key,current_revision_no,status) on ai_knowledge.categories to __CLIENT_ID___approve_exec;
grant insert(id,client_id,key,status) on ai_knowledge.categories to __CLIENT_ID___approve_exec;
grant update(current_revision_no,status,updated_at) on ai_knowledge.categories to __CLIENT_ID___approve_exec;
grant select(client_id,category_id,revision_no,name,approved_at) on ai_knowledge.category_revisions to __CLIENT_ID___approve_exec;
grant insert(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) on ai_knowledge.category_revisions to __CLIENT_ID___approve_exec;
grant select(client_id,id,category_id,current_revision_no,status) on ai_knowledge.knowledge_entries to __CLIENT_ID___approve_exec;
grant insert(id,client_id,category_id,status) on ai_knowledge.knowledge_entries to __CLIENT_ID___approve_exec;
grant update(current_revision_no,status,updated_at) on ai_knowledge.knowledge_entries to __CLIENT_ID___approve_exec;
grant select(client_id,entry_id,revision_no,title,content,approved_at) on ai_knowledge.knowledge_revisions to __CLIENT_ID___approve_exec;
grant insert(client_id,entry_id,revision_no,title,content,attributes,minimum_role,source_message_id,approved_by,approved_at) on ai_knowledge.knowledge_revisions to __CLIENT_ID___approve_exec;
grant insert(client_id,change_item_id,actor_user_id,decision,effective_role,result_revision_no,idempotency_key) on ai_knowledge.approval_events to __CLIENT_ID___approve_exec;
grant select(client_id,action,target_type,target_id,correlation_id,result) on ai_knowledge.audit_events to __CLIENT_ID___approve_exec;
grant insert(client_id,actor_user_id,action,target_type,target_id,correlation_id,result,metadata) on ai_knowledge.audit_events to __CLIENT_ID___approve_exec;
-- Writing items and revisions maintains existing expression indexes that call these pure helpers.
grant execute on function ai_knowledge.learning_scope_keys_v1(jsonb) to __CLIENT_ID___approve_exec;
grant execute on function ai_knowledge.learning_search_tokens_v1(text,boolean) to __CLIENT_ID___approve_exec;
-- One approval per proposal, enforced by the database as well as the function.
create unique index review_approval_once_idx on ai_knowledge.audit_events(client_id,target_id) where action='review.proposal.approve';
-- A trusted server must authorize platform root before invoking. The approver confirms each item's minimum role.
-- All-or-nothing: every check runs before the first write; any stale or unsupported item changes nothing.
create function ai_knowledge.approve_review_v1(p_client text,p_review_id uuid,p_version bigint,p_actor uuid,p_request_id uuid,p_items jsonb)
returns jsonb language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare r record; i record; a record; done record; x jsonb; snap jsonb; cat jsonb; cmp jsonb; tgt jsonb; step jsonb; plan jsonb:='[]'::jsonb;
 n bigint; changed bigint; ts timestamptz; fact_text text; kind text; role_text text; cat_id uuid; cat_name text; title_text text; digest text; cur uuid; depth integer; base integer; rev integer; k integer; target uuid;
 roles constant text[]:=array['public','staff','admin','owner']; ids text[]:=array[]::text[]; digests text[]:=array[]::text[]; targets uuid[]:=array[]::uuid[];
 new_names text[]:=array[]::text[]; new_roles text[]:=array[]::text[]; new_ids uuid[]:=array[]::uuid[]; created integer:=0; updated integer:=0;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_review_id is null or p_version is null or p_version<=0 or p_actor is null or p_request_id is null or jsonb_typeof(p_items) is distinct from 'array' or octet_length(p_items::text)>16384 then return '{"status":"invalid"}'::jsonb; end if;
 if jsonb_array_length(p_items) not between 1 and 50 then return '{"status":"invalid"}'::jsonb; end if;
 for x in select value from jsonb_array_elements(p_items) loop
  if jsonb_typeof(x) is distinct from 'object' then return '{"status":"invalid"}'::jsonb; end if;
  if (select count(*) from jsonb_object_keys(x))<>2 or jsonb_typeof(x->'itemId') is distinct from 'string' or jsonb_typeof(x->'minimumRole') is distinct from 'string' or x->>'itemId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or not (x->>'minimumRole'=any(roles)) or x->>'itemId'=any(ids) then return '{"status":"invalid"}'::jsonb; end if;
  ids:=array_append(ids,x->>'itemId');
 end loop;
 if current_setting('transaction_isolation')<>'read committed' then return '{"status":"invalid"}'::jsonb; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||p_client,0));
 select q.correlation_id into done from ai_knowledge.audit_events q where q.client_id=p_client and q.action='review.proposal.approve' and q.target_type='change_request' and q.target_id=p_review_id::text;
 if found then return case when done.correlation_id=p_request_id then '{"status":"ok","result":"already_done"}'::jsonb else '{"status":"closed"}'::jsonb end; end if;
 if exists(select 1 from ai_knowledge.audit_events q where q.client_id=p_client and q.action='review.proposal.reject' and q.target_type='change_request' and q.target_id=p_review_id::text) then return '{"status":"closed"}'::jsonb; end if;
 select q.status,q.version,q.created_at,q.proposed_by,q.source_message_id into r from ai_knowledge.change_requests q where q.client_id=p_client and q.id=p_review_id for update;
 if not found then return '{"status":"not_found"}'::jsonb; end if;
 if r.status not in ('draft','pending','conflict') then return '{"status":"closed"}'::jsonb; end if;
 if r.version is distinct from p_version then return '{"status":"stale","reason":"version"}'::jsonb; end if;
 select count(*) into n from (select 1 from ai_knowledge.change_items q where q.client_id=p_client and q.change_request_id=p_review_id limit 51) bounded;
 if n>50 then return '{"status":"too_large"}'::jsonb; end if;
 if n=0 or n<>cardinality(ids) or exists(select 1 from ai_knowledge.change_items q where q.client_id=p_client and q.change_request_id=p_review_id and not (q.id::text=any(ids))) then return '{"status":"invalid"}'::jsonb; end if;
 -- Pass 1: validate and plan every item against current approved knowledge. No writes.
 for i in select q.id,q.target_type,q.target_id,q.operation,q.base_revision_no,q.before_snapshot,q.proposed_snapshot,q.status from ai_knowledge.change_items q where q.client_id=p_client and q.change_request_id=p_review_id order by q.id loop
  if i.status not in ('draft','pending','conflict') or i.target_type<>'entry' or i.operation<>'create' or i.target_id is not null or i.base_revision_no is not null or i.before_snapshot is not null then return jsonb_build_object('status','not_approvable','reason','format','itemId',i.id); end if;
  snap:=i.proposed_snapshot; fact_text:=snap#>>'{fact,evidence}'; cmp:=snap->'comparison'; cat:=snap->'category';
  if snap->>'format' is distinct from 'learning_fact_v3' or jsonb_typeof(snap->'fact') is distinct from 'object' or jsonb_typeof(cmp) is distinct from 'object' or jsonb_typeof(cat) is distinct from 'object' or jsonb_typeof(snap#>'{fact,evidence}') is distinct from 'string' or char_length(fact_text) not between 1 and 500 or fact_text !~ '[^[:space:]]' then return jsonb_build_object('status','not_approvable','reason','format','itemId',i.id); end if;
  -- An uncertain fact or a non-new/update comparison needs an edit first (06D-3) or a reject.
  if snap#>'{fact,uncertain}' is distinct from 'false'::jsonb then return jsonb_build_object('status','not_approvable','reason','uncertain','itemId',i.id); end if;
  kind:=cmp->>'kind'; target:=null; base:=null;
  if kind='new' and cmp->'targets'='[]'::jsonb then null;
  elsif kind='update' and jsonb_typeof(cmp->'targets')='array' and jsonb_array_length(cmp->'targets')=1 then
   tgt:=cmp->'targets'->0;
   if jsonb_typeof(tgt) is distinct from 'object' or jsonb_typeof(tgt->'entryId') is distinct from 'string' or tgt->>'entryId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or jsonb_typeof(tgt->'baseRevisionNo') is distinct from 'number' or tgt->>'baseRevisionNo' !~ '^[1-9][0-9]{0,8}$' then return jsonb_build_object('status','not_approvable','reason','format','itemId',i.id); end if;
   target:=(tgt->>'entryId')::uuid; base:=(tgt->>'baseRevisionNo')::integer;
  else return jsonb_build_object('status','not_approvable','reason','kind','itemId',i.id);
  end if;
  role_text:=(select q.value->>'minimumRole' from jsonb_array_elements(p_items) q where q.value->>'itemId'=i.id::text);
  if jsonb_typeof(cat->'category_id')='string' and cat->>'category_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and cat->'new_category_name'='null'::jsonb and jsonb_typeof(cat->'base_revision_no')='number' and cat->>'base_revision_no' ~ '^[1-9][0-9]{0,8}$' then
   -- Existing category: same revision the proposal saw, active, with an active approved ancestry.
   cat_id:=(cat->>'category_id')::uuid; cur:=cat_id; depth:=0;
   select v.name into cat_name from ai_knowledge.categories g join ai_knowledge.category_revisions v on v.client_id=g.client_id and v.category_id=g.id and v.revision_no=g.current_revision_no where g.client_id=p_client and g.id=cat_id and g.status='active' and g.current_revision_no=(cat->>'base_revision_no')::integer and v.approved_at is not null;
   if not found then return jsonb_build_object('status','stale','reason','category','itemId',i.id); end if;
   loop
    select g.parent_id into a from ai_knowledge.categories g join ai_knowledge.category_revisions v on v.client_id=g.client_id and v.category_id=g.id and v.revision_no=g.current_revision_no where g.client_id=p_client and g.id=cur and g.status='active' and v.approved_at is not null;
    if not found or depth>=128 then return jsonb_build_object('status','stale','reason','category','itemId',i.id); end if;
    exit when a.parent_id is null;
    cur:=a.parent_id; depth:=depth+1;
   end loop;
   -- Knowledge approved in this category after the proposal was compared makes its comparison outdated.
   if exists(select 1 from ai_knowledge.knowledge_entries q join ai_knowledge.knowledge_revisions v on v.client_id=q.client_id and v.entry_id=q.id and v.revision_no=q.current_revision_no where q.client_id=p_client and q.category_id=cat_id and q.status='active' and v.approved_at>=r.created_at) then return jsonb_build_object('status','stale','reason','knowledge_changed','itemId',i.id); end if;
  elsif cat->'category_id'='null'::jsonb and cat->'base_revision_no'='null'::jsonb and jsonb_typeof(cat->'new_category_name')='string' then
   if target is not null then return jsonb_build_object('status','not_approvable','reason','category','itemId',i.id); end if;
   cat_id:=null; cat_name:=btrim(regexp_replace(normalize(cat->>'new_category_name',NFC) collate "C",'[[:space:]]+',' ','g'));
   if char_length(cat_name) not between 1 and 200 then return jsonb_build_object('status','not_approvable','reason','format','itemId',i.id); end if;
   -- A same-name category approved meanwhile means the proposal's catalog is outdated.
   if not (cat_name=any(new_names)) and (exists(select 1 from ai_knowledge.categories g where g.client_id=p_client and g.key='learned:'||md5(cat_name)) or exists(select 1 from ai_knowledge.categories g join ai_knowledge.category_revisions v on v.client_id=g.client_id and v.category_id=g.id and v.revision_no=g.current_revision_no where g.client_id=p_client and g.status='active' and btrim(regexp_replace(normalize(v.name,NFC) collate "C",'[[:space:]]+',' ','g'))=cat_name)) then return jsonb_build_object('status','stale','reason','category','itemId',i.id); end if;
  else return jsonb_build_object('status','not_approvable','reason','format','itemId',i.id);
  end if;
  title_text:=cat_name;
  if target is not null then
   if target=any(targets) then return jsonb_build_object('status','stale','reason','target','itemId',i.id); end if;
   select v.title into title_text from ai_knowledge.knowledge_entries q join ai_knowledge.knowledge_revisions v on v.client_id=q.client_id and v.entry_id=q.id and v.revision_no=q.current_revision_no where q.client_id=p_client and q.id=target and q.category_id=cat_id and q.status='active' and q.current_revision_no=base and v.approved_at is not null;
   if not found then return jsonb_build_object('status','stale','reason','target','itemId',i.id); end if;
   targets:=array_append(targets,target);
  end if;
  -- Same normalization as the existing identity index; any current approved duplicate stops the approval.
  digest:=md5(btrim(regexp_replace(normalize(fact_text,NFC) collate "C",'[[:space:]]+',' ','g')));
  if digest=any(digests) or exists(select 1 from ai_knowledge.knowledge_revisions v join ai_knowledge.knowledge_entries q on q.client_id=v.client_id and q.id=v.entry_id and q.current_revision_no=v.revision_no where v.client_id=p_client and q.status='active' and md5(btrim(regexp_replace(normalize(v.content,NFC) collate "C",'[[:space:]]+',' ','g')))=digest) then return jsonb_build_object('status','stale','reason','duplicate','itemId',i.id); end if;
  digests:=array_append(digests,digest);
  if cat_id is null then
   k:=array_position(new_names,cat_name);
   if k is null then new_names:=array_append(new_names,cat_name); new_roles:=array_append(new_roles,role_text);
   elsif array_position(roles,role_text)<array_position(roles,new_roles[k]) then new_roles[k]:=role_text;
   end if;
  end if;
  plan:=plan||jsonb_build_array(jsonb_build_object('itemId',i.id,'role',role_text,'categoryId',cat_id,'newName',case when cat_id is null then cat_name end,'title',title_text,'content',fact_text,'target',target,'base',base));
 end loop;
 -- Pass 2: write. Approval time is taken after the tenant lock so later proposals can detect it.
 ts:=clock_timestamp();
 for k in 1..coalesce(cardinality(new_names),0) loop
  new_ids:=array_append(new_ids,gen_random_uuid());
  insert into ai_knowledge.categories(id,client_id,key,status) values(new_ids[k],p_client,'learned:'||md5(new_names[k]),'draft');
  -- A new category is as open as its most open approved item; each entry keeps its own minimum role.
  insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(p_client,new_ids[k],1,new_names[k],new_roles[k],p_actor,ts);
  update ai_knowledge.categories g set current_revision_no=1,status='active',updated_at=ts where g.client_id=p_client and g.id=new_ids[k] and g.status='draft' and g.current_revision_no is null;
  get diagnostics changed=row_count;
  if changed<>1 then raise exception 'Review approval category mismatch' using errcode='40001'; end if;
 end loop;
 for step in select value from jsonb_array_elements(plan) loop
  if step->'target'='null'::jsonb then
   cat_id:=coalesce((step->>'categoryId')::uuid,new_ids[array_position(new_names,step->>'newName')]);
   target:=md5('review-approve-entry:v1:'||(step->>'itemId'))::uuid; rev:=1;
   insert into ai_knowledge.knowledge_entries(id,client_id,category_id,status) values(target,p_client,cat_id,'draft');
   insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,attributes,minimum_role,source_message_id,approved_by,approved_at) values(p_client,target,rev,step->>'title',step->>'content','{}'::jsonb,step->>'role',r.source_message_id,p_actor,ts);
   update ai_knowledge.knowledge_entries q set current_revision_no=rev,status='active',updated_at=ts where q.client_id=p_client and q.id=target and q.status='draft' and q.current_revision_no is null;
   created:=created+1;
  else
   target:=(step->>'target')::uuid; rev:=(step->>'base')::integer+1;
   insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,attributes,minimum_role,source_message_id,approved_by,approved_at) values(p_client,target,rev,step->>'title',step->>'content','{}'::jsonb,step->>'role',r.source_message_id,p_actor,ts);
   update ai_knowledge.knowledge_entries q set current_revision_no=rev,updated_at=ts where q.client_id=p_client and q.id=target and q.status='active' and q.current_revision_no=rev-1;
   updated:=updated+1;
  end if;
  get diagnostics changed=row_count;
  if changed<>1 then raise exception 'Review approval entry mismatch' using errcode='40001'; end if;
  insert into ai_knowledge.approval_events(client_id,change_item_id,actor_user_id,decision,effective_role,result_revision_no,idempotency_key) values(p_client,(step->>'itemId')::uuid,p_actor,'approve','platform_admin',rev,md5('review-approve:v1:'||p_request_id::text||':'||(step->>'itemId'))::uuid);
 end loop;
 update ai_knowledge.change_items q set status='approved' where q.client_id=p_client and q.change_request_id=p_review_id and q.status in ('draft','pending','conflict');
 get diagnostics changed=row_count;
 if changed<>n then raise exception 'Review approval item mismatch' using errcode='40001'; end if;
 update ai_knowledge.change_requests q set status='approved',version=q.version+1,updated_at=ts where q.client_id=p_client and q.id=p_review_id and q.version=p_version and q.status in ('draft','pending','conflict');
 get diagnostics changed=row_count;
 if changed<>1 then raise exception 'Review approval version mismatch' using errcode='40001'; end if;
 -- Metadata holds counts and flags only, never fact text. Self-approval is allowed and recorded explicitly.
 insert into ai_knowledge.audit_events(client_id,actor_user_id,action,target_type,target_id,correlation_id,result,metadata)
  values(p_client,p_actor,'review.proposal.approve','change_request',p_review_id::text,p_request_id,'success',jsonb_build_object('fromStatus',r.status,'fromVersion',r.version::text,'items',n,'created',created,'updated',updated,'categoriesCreated',coalesce(cardinality(new_names),0),'selfApproval',r.proposed_by=p_actor,'roles',(select jsonb_object_agg(q.role,q.cnt) from (select s.value->>'role' as role,count(*) as cnt from jsonb_array_elements(plan) s group by 1) q)));
 return jsonb_build_object('status','ok','result','approved','requestVersion',(r.version+1)::text,'created',created,'updated',updated,'categoriesCreated',coalesce(cardinality(new_names),0));
end; $$;
revoke all on function ai_knowledge.approve_review_v1(text,uuid,bigint,uuid,uuid,jsonb) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.approve_review_v1(text,uuid,bigint,uuid,uuid,jsonb) owner to __CLIENT_ID___approve_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___approve_exec;
grant execute on function ai_knowledge.approve_review_v1(text,uuid,bigint,uuid,uuid,jsonb) to __CLIENT_ID___conv_write;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_approve_exec'; w text:=c||'_conv_write'; f regprocedure:='ai_knowledge.approve_review_v1(text,uuid,bigint,uuid,uuid,jsonb)'::regprocedure;
 actor uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); ec uuid:=gen_random_uuid(); e1 uuid:=gen_random_uuid();
 ra uuid:=gen_random_uuid(); rb uuid:=gen_random_uuid(); rc uuid:=gen_random_uuid(); rd uuid:=gen_random_uuid(); re uuid:=gen_random_uuid(); rf uuid:=gen_random_uuid(); rg uuid:=gen_random_uuid();
 a1 uuid:='00000000-0000-4000-8000-000000000001'; a2 uuid:='00000000-0000-4000-8000-000000000002'; b1 uuid:=gen_random_uuid(); c1 uuid:=gen_random_uuid(); d1 uuid:=gen_random_uuid(); e2 uuid:=gen_random_uuid(); f1 uuid:=gen_random_uuid(); g1 uuid:=gen_random_uuid();
 k1 uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid(); k3 uuid:=gen_random_uuid(); newcat jsonb:=jsonb_build_object('category_id',null,'new_category_name','  주차   안내 ','base_revision_no',null); oldcat jsonb; t0 timestamptz:='2020-01-01T00:00:00Z'; t1 timestamptz:='2020-01-02T00:00:00Z';
 before_rows jsonb; after_rows jsonb; v jsonb; items_a jsonb;
begin
 if not exists(select 1 from pg_roles where rolname=e and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname in (e,w)) or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(e,n.oid,'USAGE,CREATE')) then raise exception 'STOP: unsafe approval executor'; end if;
 if not exists(select 1 from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid=f and a.rolname=e and p.provolatile='v' and p.prosecdef and 'row_security=on'=any(p.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(q,' ','') from unnest(p.proconfig) z(q)))) or not has_function_privilege(w,f,'EXECUTE') or exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=f and a.privilege_type='EXECUTE' and (a.grantee not in (p.proowner,(select oid from pg_roles where rolname=w)) or (a.grantee<>p.proowner and a.is_grantable))) then raise exception 'STOP: approval function grants'; end if;
 -- Executor: no table-wide privilege, no delete, no references, only the listed columns.
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (has_table_privilege(e,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,x.oid,'REFERENCES') or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: excessive approval grants'; end if;
 if exists(select 1 from pg_attribute a join pg_class x on x.oid=a.attrelid join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and a.attnum>0 and not a.attisdropped and (
   has_column_privilege(e,x.oid,a.attnum,'SELECT') is distinct from (case x.relname when 'change_requests' then a.attname in ('client_id','id','status','version','created_at','proposed_by','source_message_id') when 'change_items' then a.attname in ('client_id','id','change_request_id','target_type','target_id','operation','base_revision_no','before_snapshot','proposed_snapshot','status') when 'categories' then a.attname in ('client_id','id','parent_id','key','current_revision_no','status') when 'category_revisions' then a.attname in ('client_id','category_id','revision_no','name','approved_at') when 'knowledge_entries' then a.attname in ('client_id','id','category_id','current_revision_no','status') when 'knowledge_revisions' then a.attname in ('client_id','entry_id','revision_no','title','content','approved_at') when 'audit_events' then a.attname in ('client_id','action','target_type','target_id','correlation_id','result') else false end)
   or has_column_privilege(e,x.oid,a.attnum,'UPDATE') is distinct from (case x.relname when 'change_requests' then a.attname in ('status','version','updated_at') when 'change_items' then a.attname='status' when 'categories' then a.attname in ('current_revision_no','status','updated_at') when 'knowledge_entries' then a.attname in ('current_revision_no','status','updated_at') else false end)
   or has_column_privilege(e,x.oid,a.attnum,'INSERT') is distinct from (case x.relname when 'categories' then a.attname in ('id','client_id','key','status') when 'category_revisions' then a.attname in ('client_id','category_id','revision_no','name','minimum_role','approved_by','approved_at') when 'knowledge_entries' then a.attname in ('id','client_id','category_id','status') when 'knowledge_revisions' then a.attname in ('client_id','entry_id','revision_no','title','content','attributes','minimum_role','source_message_id','approved_by','approved_at') when 'approval_events' then a.attname in ('client_id','change_item_id','actor_user_id','decision','effective_role','result_revision_no','idempotency_key') when 'audit_events' then a.attname in ('client_id','actor_user_id','action','target_type','target_id','correlation_id','result','metadata') else false end))) then raise exception 'STOP: approval column grants'; end if;
 if (select count(*) from pg_policy p where p.polroles=array[(select oid from pg_roles where rolname=e)])<>17 or (select count(*) from pg_policy p where p.polroles=array[(select oid from pg_roles where rolname=e)] and p.polname like 'review\_approval\_%')<>17 or not exists(select 1 from pg_index where indexrelid=to_regclass('ai_knowledge.review_approval_once_idx') and indisunique and indisvalid and indisready) or not has_function_privilege(e,'ai_knowledge.learning_scope_keys_v1(jsonb)','EXECUTE') or not has_function_privilege(e,'ai_knowledge.learning_search_tokens_v1(text,boolean)','EXECUTE') then raise exception 'STOP: approval policies'; end if;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_knowledge.audit_events),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.category_revisions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_billing.requests)) into before_rows;
 begin
  -- Privileged synthetic fixture only, rolled back below; exercises the function through executor ownership.
  insert into ai_knowledge.conversations(id,client_id,actor_user_id,mode) values(cv,c,actor,'auto');
  insert into ai_knowledge.conversation_messages(id,client_id,conversation_id,seq,role,content,intent,created_at) values(u,c,cv,1,'user','verification','learning',t1);
  insert into ai_knowledge.categories(id,client_id,key,status) values(ec,c,'verification-hours','draft');
  insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(c,ec,1,'진료 안내','public',other,t0);
  update ai_knowledge.categories set current_revision_no=1,status='active' where id=ec;
  insert into ai_knowledge.knowledge_entries(id,client_id,category_id,status) values(e1,c,ec,'draft');
  insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,e1,1,'진료 안내','평일 오전 9시 진료','public',other,t0);
  update ai_knowledge.knowledge_entries set current_revision_no=1,status='active' where id=e1;
  oldcat:=jsonb_build_object('category_id',ec,'new_category_name',null,'base_revision_no',1);
  insert into ai_knowledge.change_requests(id,client_id,conversation_id,source_message_id,proposed_by,status,version,created_at) values(ra,c,cv,u,actor,'draft',1,t1),(rb,c,cv,u,other,'conflict',2,t1),(rc,c,cv,u,actor,'draft',1,t1),(rd,c,cv,u,actor,'draft',1,t1),(re,c,cv,u,actor,'draft',1,t1),(rf,c,cv,u,actor,'draft',1,t1),(rg,c,cv,u,actor,'draft',1,t1);
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key)
   select q.id,c,q.req,'entry','create',jsonb_build_object('format','learning_fact_v3','intent','learning','category',q.cat,'fact',jsonb_build_object('evidence',q.ev,'suggested_minimum_role','public','uncertain',q.unc),'comparison',jsonb_build_object('kind',q.kind,'targets',q.tg,'exactDuplicateIds','[]'::jsonb,'normalizedDuplicateIds','[]'::jsonb,'snapshotFingerprint',repeat('a',64)),'attributes','[]'::jsonb),'owner','owner',q.st,q.id
   from (values (a1,ra,newcat,'주차 2대 가능',false,'new','[]'::jsonb,'draft'),(a2,ra,newcat,'주차 무료',false,'new','[]'::jsonb,'draft'),
    (b1,rb,oldcat,'평일 오전 10시 진료',false,'update',jsonb_build_array(jsonb_build_object('entryId',e1,'baseRevisionNo',1)),'conflict'),
    (c1,rc,oldcat,'토요일 진료',true,'new','[]'::jsonb,'draft'),(d1,rd,oldcat,'일요일 휴진',false,'duplicate',jsonb_build_array(jsonb_build_object('entryId',e1,'baseRevisionNo',1)),'draft'),
    (e2,re,oldcat,E' 평일  오전 9시\t진료',false,'new','[]'::jsonb,'draft'),(f1,rf,oldcat,'평일 오전 8시 진료',false,'update',jsonb_build_array(jsonb_build_object('entryId',e1,'baseRevisionNo',1)),'draft'),
    (g1,rg,jsonb_build_object('category_id',null,'new_category_name','진료  안내','base_revision_no',null),'공휴일 휴진',false,'new','[]'::jsonb,'draft')) q(id,req,cat,ev,unc,kind,tg,st);
  items_a:=jsonb_build_array(jsonb_build_object('itemId',a1,'minimumRole','public'),jsonb_build_object('itemId',a2,'minimumRole','staff'));
  -- Input guards.
  if ai_knowledge.approve_review_v1(c||'_other',ra,1,actor,k1,items_a)->>'status' is distinct from 'invalid' or ai_knowledge.approve_review_v1(c,ra,null,actor,k1,items_a)->>'status' is distinct from 'invalid' or ai_knowledge.approve_review_v1(c,ra,1,null,k1,items_a)->>'status' is distinct from 'invalid'
   or ai_knowledge.approve_review_v1(c,ra,1,actor,k1,jsonb_build_array(items_a->0))->>'status' is distinct from 'invalid' or ai_knowledge.approve_review_v1(c,ra,1,actor,k1,items_a||jsonb_build_array(items_a->0))->>'status' is distinct from 'invalid'
   or ai_knowledge.approve_review_v1(c,ra,1,actor,k1,jsonb_build_array(items_a->0,jsonb_build_object('itemId',a2,'minimumRole','root')))->>'status' is distinct from 'invalid' or ai_knowledge.approve_review_v1(c,ra,1,actor,k1,jsonb_build_array(items_a->0,(items_a->1)||'{"extra":1}'))->>'status' is distinct from 'invalid'
   or ai_knowledge.approve_review_v1(c,ra,1,actor,k1,'[]'::jsonb)->>'status' is distinct from 'invalid' or ai_knowledge.approve_review_v1(c,ra,1,actor,k1,'{}'::jsonb)->>'status' is distinct from 'invalid' then raise exception 'STOP: invalid approval accepted'; end if;
  -- State checks: nothing below may write.
  if ai_knowledge.approve_review_v1(c,ra,2,actor,k1,items_a) is distinct from '{"status":"stale","reason":"version"}'::jsonb or ai_knowledge.approve_review_v1(c,u,1,actor,k1,items_a) is distinct from '{"status":"not_found"}'::jsonb
   or ai_knowledge.approve_review_v1(c,rc,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',c1,'minimumRole','owner'))) is distinct from jsonb_build_object('status','not_approvable','reason','uncertain','itemId',c1)
   or ai_knowledge.approve_review_v1(c,rd,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',d1,'minimumRole','owner'))) is distinct from jsonb_build_object('status','not_approvable','reason','kind','itemId',d1)
   or ai_knowledge.approve_review_v1(c,re,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',e2,'minimumRole','owner'))) is distinct from jsonb_build_object('status','stale','reason','duplicate','itemId',e2)
   or ai_knowledge.approve_review_v1(c,rg,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',g1,'minimumRole','owner'))) is distinct from jsonb_build_object('status','stale','reason','category','itemId',g1) then raise exception 'STOP: approval state checks'; end if;
  if exists(select 1 from ai_knowledge.change_requests where id in (ra,rb,rc,rd,re,rf,rg) and status not in ('draft','conflict')) or (select count(*) from ai_knowledge.knowledge_entries where client_id=c)<>1 or exists(select 1 from ai_knowledge.approval_events where decision='approve') then raise exception 'STOP: rejected approval wrote'; end if;
  -- Two new facts sharing one new category; self-approval by the proposer.
  v:=ai_knowledge.approve_review_v1(c,ra,1,actor,k1,items_a);
  if v is distinct from '{"status":"ok","result":"approved","requestVersion":"2","created":2,"updated":0,"categoriesCreated":1}'::jsonb or ai_knowledge.approve_review_v1(c,ra,1,actor,k1,items_a) is distinct from '{"status":"ok","result":"already_done"}'::jsonb or ai_knowledge.approve_review_v1(c,ra,2,actor,k2,items_a) is distinct from '{"status":"closed"}'::jsonb or ai_knowledge.decide_review_v1(c,'proposal',ra,2,actor,k2,null) is distinct from '{"status":"not_found"}'::jsonb then raise exception 'STOP: approve new (%)',v; end if;
  if not exists(select 1 from ai_knowledge.categories g join ai_knowledge.category_revisions v2 on v2.category_id=g.id and v2.revision_no=g.current_revision_no where g.key='learned:'||md5('주차 안내') and g.status='active' and g.parent_id is null and v2.name='주차 안내' and v2.minimum_role='public' and v2.approved_by=actor)
   or (select count(*) from ai_knowledge.knowledge_entries q join ai_knowledge.knowledge_revisions v2 on v2.entry_id=q.id and v2.revision_no=q.current_revision_no where q.id in (md5('review-approve-entry:v1:'||a1::text)::uuid,md5('review-approve-entry:v1:'||a2::text)::uuid) and q.status='active' and v2.title='주차 안내' and v2.source_message_id=u and v2.approved_by=actor and v2.attributes='{}'::jsonb)<>2
   or (select array_agg(x.content order by x.content) from ai_knowledge.read_approved_entries_v1(c,'public',null,50) x) is distinct from array['주차 2대 가능','평일 오전 9시 진료']
   or (select count(*) from ai_knowledge.read_approved_entries_v1(c,'staff',null,50))<>3
   or (select status||':'||version from ai_knowledge.change_requests where id=ra) is distinct from 'approved:2' or (select count(*) from ai_knowledge.change_items where change_request_id=ra and status='approved')<>2
   or (select count(*) from ai_knowledge.approval_events where change_item_id in (a1,a2) and decision='approve' and effective_role='platform_admin' and actor_user_id=actor and result_revision_no=1 and reason is null and idempotency_key=md5('review-approve:v1:'||k1::text||':'||change_item_id::text)::uuid)<>2
   or (select metadata from ai_knowledge.audit_events where action='review.proposal.approve' and target_id=ra::text and correlation_id=k1 and actor_user_id=actor) is distinct from '{"fromStatus":"draft","fromVersion":"1","items":2,"created":2,"updated":0,"categoriesCreated":1,"selfApproval":true,"roles":{"public":1,"staff":1}}'::jsonb then raise exception 'STOP: approve new side effects'; end if;
  -- Update of an existing entry from a conflict-flagged request by a different proposer.
  -- Each call is its own statement so later checks read its committed-in-transaction effects.
  v:=ai_knowledge.approve_review_v1(c,rb,2,actor,k3,jsonb_build_array(jsonb_build_object('itemId',b1,'minimumRole','public')));
  if v is distinct from '{"status":"ok","result":"approved","requestVersion":"3","created":0,"updated":1,"categoriesCreated":0}'::jsonb
   or (select k.current_revision_no::text||':'||v2.title||':'||v2.content||':'||v2.minimum_role from ai_knowledge.knowledge_entries k join ai_knowledge.knowledge_revisions v2 on v2.entry_id=k.id and v2.revision_no=k.current_revision_no where k.id=e1) is distinct from '2:진료 안내:평일 오전 10시 진료:public'
   or (select content from ai_knowledge.knowledge_revisions where entry_id=e1 and revision_no=1) is distinct from '평일 오전 9시 진료'
   or (select metadata->>'selfApproval' from ai_knowledge.audit_events where correlation_id=k3) is distinct from 'false' then raise exception 'STOP: approve update'; end if;
  -- The competing update saw revision 1; the duplicate proposal is now new text but its category changed after it.
  if ai_knowledge.approve_review_v1(c,rf,1,actor,k2,jsonb_build_array(jsonb_build_object('itemId',f1,'minimumRole','public'))) is distinct from jsonb_build_object('status','stale','reason','knowledge_changed','itemId',f1)
   or ai_knowledge.approve_review_v1(c,re,1,actor,k2,jsonb_build_array(jsonb_build_object('itemId',e2,'minimumRole','public'))) is distinct from jsonb_build_object('status','stale','reason','knowledge_changed','itemId',e2) then raise exception 'STOP: approval staleness'; end if;
  -- Reject, then approve is closed.
  v:=ai_knowledge.decide_review_v1(c,'proposal',rd,1,actor,k2,null);
  if v->>'result' is distinct from 'rejected' or ai_knowledge.approve_review_v1(c,rd,2,actor,gen_random_uuid(),jsonb_build_array(jsonb_build_object('itemId',d1,'minimumRole','owner'))) is distinct from '{"status":"closed"}'::jsonb then raise exception 'STOP: reject then approve'; end if;
  if (select array_agg(x.review_id order by x.review_id) from ai_knowledge.read_review_queue_v2(c,'proposal',null,null,50) x where x.review_id in (ra,rb,rc,rd,re,rf,rg)) is distinct from (select array_agg(z order by z) from unnest(array[rc,re,rf,rg]) z) or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: queue after approval'; end if;
  raise exception 'intentional review approval rollback' using errcode='P0612';
 exception when sqlstate 'P0612' then null;
 end;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_knowledge.audit_events),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.category_revisions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_billing.requests)) into after_rows;
 if before_rows is distinct from after_rows or exists(select 1 from ai_knowledge.audit_events where action='review.proposal.approve') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: approval fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 06D-2 SQL PASS' as result,1 as verified_approval_rpc,17 as approval_policies,0 as persistent_fixture_rows;
