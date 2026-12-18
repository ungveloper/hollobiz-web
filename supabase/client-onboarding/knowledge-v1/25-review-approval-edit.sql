-- STEP 06D-3 | __CLIENT_ID__ | approve with approver edits (text, explicit new/update action, new category name).
-- Adds one function owned by the existing 06D-2 executor; no new role, grant or policy. Original proposals stay unchanged.
-- approve_review_v1 stays for the previous server until this code is deployed. Do not rerun after PASS.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_approve_exec'; w text:=c||'_conv_write';
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 -- Duplicate-run guard.
 if to_regprocedure('ai_knowledge.approve_review_v2(text,uuid,bigint,uuid,uuid,jsonb)') is not null then raise exception 'STOP: already installed or unexpected state'; end if;
 -- 06D-2 must be installed as shipped: executor, v1 function, 17 policies, once index.
 if not exists(select 1 from pg_roles where rolname=e and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or not exists(select 1 from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.approve_review_v1(text,uuid,bigint,uuid,uuid,jsonb)') and a.rolname=e and p.prosecdef and has_function_privilege(w,p.oid,'EXECUTE')) or (select count(*) from pg_policy p where p.polroles=array[(select oid from pg_roles where rolname=e)] and p.polname like 'review\_approval\_%')<>17 or to_regclass('ai_knowledge.review_approval_once_idx') is null then raise exception 'STOP: previous approval step required'; end if;
 if not exists(select 1 from pg_roles where rolname=w and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname in (e,w)) or has_schema_privilege(w,'ai_knowledge','CREATE') or has_schema_privilege(e,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe existing roles'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||c,0));
 -- The executor needs CREATE only while the function is created and owned; it is revoked again below.
 execute format('grant create on schema ai_knowledge to %I',e);
end; $$;
-- Same all-or-nothing approval as v1. An item may carry an approver edit {content, action new|update, target, categoryName}:
-- the edited text is approved instead of the proposed text, uncertain/kind checks are replaced by the approver's explicit choice,
-- an update names one of the entries this proposal was compared with plus the revision the approver saw (CAS).
create function ai_knowledge.approve_review_v2(p_client text,p_review_id uuid,p_version bigint,p_actor uuid,p_request_id uuid,p_items jsonb)
returns jsonb language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare r record; i record; a record; done record; x jsonb; y jsonb; edited integer:=0; snap jsonb; cat jsonb; cmp jsonb; tgt jsonb; step jsonb; plan jsonb:='[]'::jsonb;
 n bigint; changed bigint; ts timestamptz; fact_text text; kind text; role_text text; cat_id uuid; cat_name text; title_text text; digest text; cur uuid; depth integer; base integer; rev integer; k integer; target uuid;
 roles constant text[]:=array['public','staff','admin','owner']; ids text[]:=array[]::text[]; digests text[]:=array[]::text[]; targets uuid[]:=array[]::uuid[];
 new_names text[]:=array[]::text[]; new_roles text[]:=array[]::text[]; new_ids uuid[]:=array[]::uuid[]; created integer:=0; updated integer:=0;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_review_id is null or p_version is null or p_version<=0 or p_actor is null or p_request_id is null or jsonb_typeof(p_items) is distinct from 'array' or octet_length(p_items::text)>131072 then return '{"status":"invalid"}'::jsonb; end if;
 if jsonb_array_length(p_items) not between 1 and 50 then return '{"status":"invalid"}'::jsonb; end if;
 for x in select value from jsonb_array_elements(p_items) loop
  if jsonb_typeof(x) is distinct from 'object' then return '{"status":"invalid"}'::jsonb; end if;
  if (select count(*) from jsonb_object_keys(x))<>(case when x ? 'edit' then 3 else 2 end) or jsonb_typeof(x->'itemId') is distinct from 'string' or jsonb_typeof(x->'minimumRole') is distinct from 'string' or x->>'itemId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or not (x->>'minimumRole'=any(roles)) or x->>'itemId'=any(ids) then return '{"status":"invalid"}'::jsonb; end if;
  -- Optional approver edit: replaces the fact text and states the action explicitly.
  if x ? 'edit' then
   y:=x->'edit';
   if jsonb_typeof(y) is distinct from 'object' or (select count(*) from jsonb_object_keys(y))<>4 or not (y ?& array['content','action','target','categoryName']) or jsonb_typeof(y->'content') is distinct from 'string' or char_length(y->>'content') not between 1 and 500 or y->>'content' !~ '[^[:space:]]' or jsonb_typeof(y->'action') is distinct from 'string' or not (y->>'action' in ('new','update')) then return '{"status":"invalid"}'::jsonb; end if;
   if y->>'action'='new' and y->'target' is distinct from 'null'::jsonb then return '{"status":"invalid"}'::jsonb; end if;
   if y->>'action'='update' and (jsonb_typeof(y->'target') is distinct from 'object' or (select count(*) from jsonb_object_keys(y->'target'))<>2 or jsonb_typeof(y#>'{target,entryId}') is distinct from 'string' or y#>>'{target,entryId}' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or jsonb_typeof(y#>'{target,revisionNo}') is distinct from 'number' or y#>>'{target,revisionNo}' !~ '^[1-9][0-9]{0,8}$' or y->'categoryName' is distinct from 'null'::jsonb) then return '{"status":"invalid"}'::jsonb; end if;
   if y->'categoryName' is distinct from 'null'::jsonb and (jsonb_typeof(y->'categoryName') is distinct from 'string' or char_length(btrim(regexp_replace(normalize(y->>'categoryName',NFC) collate "C",'[[:space:]]+',' ','g'))) not between 1 and 200) then return '{"status":"invalid"}'::jsonb; end if;
  end if;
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
  role_text:=(select q.value->>'minimumRole' from jsonb_array_elements(p_items) q where q.value->>'itemId'=i.id::text);
  y:=(select q.value->'edit' from jsonb_array_elements(p_items) q where q.value->>'itemId'=i.id::text);
  if y is null then
  -- Unedited: an uncertain fact or a non-new/update comparison needs an edit or a reject.
  if snap#>'{fact,uncertain}' is distinct from 'false'::jsonb then return jsonb_build_object('status','not_approvable','reason','uncertain','itemId',i.id); end if;
  kind:=cmp->>'kind'; target:=null; base:=null;
  if kind='new' and cmp->'targets'='[]'::jsonb then null;
  elsif kind='update' and jsonb_typeof(cmp->'targets')='array' and jsonb_array_length(cmp->'targets')=1 then
   tgt:=cmp->'targets'->0;
   if jsonb_typeof(tgt) is distinct from 'object' or jsonb_typeof(tgt->'entryId') is distinct from 'string' or tgt->>'entryId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or jsonb_typeof(tgt->'baseRevisionNo') is distinct from 'number' or tgt->>'baseRevisionNo' !~ '^[1-9][0-9]{0,8}$' then return jsonb_build_object('status','not_approvable','reason','format','itemId',i.id); end if;
   target:=(tgt->>'entryId')::uuid; base:=(tgt->>'baseRevisionNo')::integer;
  else return jsonb_build_object('status','not_approvable','reason','kind','itemId',i.id);
  end if;
  else
   -- Edited: the approver confirmed the text and chose the action; an update may only name an entry this proposal was compared with.
   edited:=edited+1; fact_text:=regexp_replace(y->>'content','^[[:space:]]+|[[:space:]]+$','','g'); target:=null; base:=null;
   if y->>'action'='update' then
    if jsonb_typeof(cmp->'targets') is distinct from 'array' or not exists(select 1 from jsonb_array_elements(cmp->'targets') t where t.value->>'entryId'=y#>>'{target,entryId}') then return jsonb_build_object('status','not_approvable','reason','edit','itemId',i.id); end if;
    target:=(y#>>'{target,entryId}')::uuid; base:=(y#>>'{target,revisionNo}')::integer;
   end if;
  end if;
  if y is not null and target is not null then
   -- Edited update: CAS on the revision the approver saw; the entry keeps its own category and title.
   if target=any(targets) then return jsonb_build_object('status','stale','reason','target','itemId',i.id); end if;
   select q.category_id,v.title into cat_id,title_text from ai_knowledge.knowledge_entries q join ai_knowledge.knowledge_revisions v on v.client_id=q.client_id and v.entry_id=q.id and v.revision_no=q.current_revision_no where q.client_id=p_client and q.id=target and q.status='active' and q.current_revision_no=base and v.approved_at is not null;
   if not found then return jsonb_build_object('status','stale','reason','target','itemId',i.id); end if;
   targets:=array_append(targets,target); cat_name:=null;
  else
  if jsonb_typeof(cat->'category_id')='string' and cat->>'category_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and cat->'new_category_name'='null'::jsonb and jsonb_typeof(cat->'base_revision_no')='number' and cat->>'base_revision_no' ~ '^[1-9][0-9]{0,8}$' then
   -- Existing category: same revision the proposal saw, active, with an active approved ancestry.
   if y is not null and y->'categoryName' is distinct from 'null'::jsonb then return jsonb_build_object('status','not_approvable','reason','category','itemId',i.id); end if;
   cat_id:=(cat->>'category_id')::uuid; cur:=cat_id; depth:=0;
   select v.name into cat_name from ai_knowledge.categories g join ai_knowledge.category_revisions v on v.client_id=g.client_id and v.category_id=g.id and v.revision_no=g.current_revision_no where g.client_id=p_client and g.id=cat_id and g.status='active' and g.current_revision_no=(cat->>'base_revision_no')::integer and v.approved_at is not null;
   if not found then return jsonb_build_object('status','stale','reason','category','itemId',i.id); end if;
   loop
    select g.parent_id into a from ai_knowledge.categories g join ai_knowledge.category_revisions v on v.client_id=g.client_id and v.category_id=g.id and v.revision_no=g.current_revision_no where g.client_id=p_client and g.id=cur and g.status='active' and v.approved_at is not null;
    if not found or depth>=128 then return jsonb_build_object('status','stale','reason','category','itemId',i.id); end if;
    exit when a.parent_id is null;
    cur:=a.parent_id; depth:=depth+1;
   end loop;
   -- Unedited: knowledge approved in this category after the proposal was compared makes its comparison outdated.
   -- Edited: the approver compared against current knowledge; duplicates are still refused below.
   if y is null and exists(select 1 from ai_knowledge.knowledge_entries q join ai_knowledge.knowledge_revisions v on v.client_id=q.client_id and v.entry_id=q.id and v.revision_no=q.current_revision_no where q.client_id=p_client and q.category_id=cat_id and q.status='active' and v.approved_at>=r.created_at) then return jsonb_build_object('status','stale','reason','knowledge_changed','itemId',i.id); end if;
  elsif cat->'category_id'='null'::jsonb and cat->'base_revision_no'='null'::jsonb and jsonb_typeof(cat->'new_category_name')='string' then
   if target is not null then return jsonb_build_object('status','not_approvable','reason','category','itemId',i.id); end if;
   cat_id:=null; cat_name:=btrim(regexp_replace(normalize(coalesce(y->>'categoryName',cat->>'new_category_name'),NFC) collate "C",'[[:space:]]+',' ','g'));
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
  values(p_client,p_actor,'review.proposal.approve','change_request',p_review_id::text,p_request_id,'success',jsonb_build_object('fromStatus',r.status,'fromVersion',r.version::text,'items',n,'created',created,'updated',updated,'categoriesCreated',coalesce(cardinality(new_names),0),'selfApproval',r.proposed_by=p_actor,'edited',edited,'roles',(select jsonb_object_agg(q.role,q.cnt) from (select s.value->>'role' as role,count(*) as cnt from jsonb_array_elements(plan) s group by 1) q)));
 return jsonb_build_object('status','ok','result','approved','requestVersion',(r.version+1)::text,'created',created,'updated',updated,'categoriesCreated',coalesce(cardinality(new_names),0));
end; $$;
revoke all on function ai_knowledge.approve_review_v2(text,uuid,bigint,uuid,uuid,jsonb) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.approve_review_v2(text,uuid,bigint,uuid,uuid,jsonb) owner to __CLIENT_ID___approve_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___approve_exec;
grant execute on function ai_knowledge.approve_review_v2(text,uuid,bigint,uuid,uuid,jsonb) to __CLIENT_ID___conv_write;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_approve_exec'; w text:=c||'_conv_write'; f regprocedure:='ai_knowledge.approve_review_v2(text,uuid,bigint,uuid,uuid,jsonb)'::regprocedure;
 actor uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); ec uuid:=gen_random_uuid(); e1 uuid:=gen_random_uuid();
 ra uuid:=gen_random_uuid(); rb uuid:=gen_random_uuid(); rc uuid:=gen_random_uuid(); rd uuid:=gen_random_uuid(); rf uuid:=gen_random_uuid(); rg uuid:=gen_random_uuid();
 a1 uuid:=gen_random_uuid(); b1 uuid:=gen_random_uuid(); c1 uuid:=gen_random_uuid(); d1 uuid:=gen_random_uuid(); f1 uuid:=gen_random_uuid(); g1 uuid:=gen_random_uuid();
 k1 uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid(); oldcat jsonb; t0 timestamptz:='2020-01-01T00:00:00Z'; t1 timestamptz:='2020-01-02T00:00:00Z';
 before_rows jsonb; after_rows jsonb; v jsonb; ed jsonb;
begin
 if has_schema_privilege(e,'ai_knowledge','CREATE') or not exists(select 1 from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid=f and a.rolname=e and p.provolatile='v' and p.prosecdef and 'row_security=on'=any(p.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(q,' ','') from unnest(p.proconfig) z(q)))) or not has_function_privilege(w,f,'EXECUTE') or exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=f and a.privilege_type='EXECUTE' and (a.grantee not in (p.proowner,(select oid from pg_roles where rolname=w)) or (a.grantee<>p.proowner and a.is_grantable))) then raise exception 'STOP: approval v2 function grants'; end if;
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (has_table_privilege(e,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,x.oid,'REFERENCES') or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) or (select count(*) from pg_policy p where p.polroles=array[(select oid from pg_roles where rolname=e)])<>17 then raise exception 'STOP: approval executor changed'; end if;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_knowledge.audit_events),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.category_revisions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_billing.requests)) into before_rows;
 begin
  -- Privileged synthetic fixture only, rolled back below.
  insert into ai_knowledge.conversations(id,client_id,actor_user_id,mode) values(cv,c,actor,'auto');
  insert into ai_knowledge.conversation_messages(id,client_id,conversation_id,seq,role,content,intent,created_at) values(u,c,cv,1,'user','verification','learning',t1);
  insert into ai_knowledge.categories(id,client_id,key,status) values(ec,c,'verification-hours','draft');
  insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(c,ec,1,'진료 안내','public',other,t0);
  update ai_knowledge.categories set current_revision_no=1,status='active' where id=ec;
  insert into ai_knowledge.knowledge_entries(id,client_id,category_id,status) values(e1,c,ec,'draft');
  insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,e1,1,'진료 안내','평일 오전 9시 진료','public',other,t0);
  update ai_knowledge.knowledge_entries set current_revision_no=1,status='active' where id=e1;
  oldcat:=jsonb_build_object('category_id',ec,'new_category_name',null,'base_revision_no',1);
  insert into ai_knowledge.change_requests(id,client_id,conversation_id,source_message_id,proposed_by,status,version,created_at) values(ra,c,cv,u,actor,'draft',1,t1),(rb,c,cv,u,other,'conflict',2,t1),(rc,c,cv,u,actor,'draft',1,t1),(rd,c,cv,u,actor,'draft',1,t1),(rf,c,cv,u,actor,'draft',1,t1),(rg,c,cv,u,actor,'draft',1,t1);
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key)
   select q.id,c,q.req,'entry','create',jsonb_build_object('format','learning_fact_v3','intent','learning','category',q.cat,'fact',jsonb_build_object('evidence',q.ev,'suggested_minimum_role','public','uncertain',q.unc),'comparison',jsonb_build_object('kind',q.kind,'targets',q.tg,'exactDuplicateIds','[]'::jsonb,'normalizedDuplicateIds','[]'::jsonb,'snapshotFingerprint',repeat('a',64)),'attributes','[]'::jsonb),'owner','owner',q.st,q.id
   from (values (a1,ra,jsonb_build_object('category_id',null,'new_category_name','주차 안내','base_revision_no',null),'주차 가능',false,'new','[]'::jsonb,'draft'),
    (b1,rb,oldcat,'평일 오전 10시 진료',false,'update',jsonb_build_array(jsonb_build_object('entryId',e1,'baseRevisionNo',1)),'conflict'),
    (c1,rc,oldcat,'토요일 오후 휴진 같음',true,'uncertain','[]'::jsonb,'draft'),
    (d1,rd,oldcat,'평일 오전 9시 진료',false,'duplicate',jsonb_build_array(jsonb_build_object('entryId',e1,'baseRevisionNo',1)),'draft'),
    (f1,rf,oldcat,'평일 오전 8시 진료',false,'update',jsonb_build_array(jsonb_build_object('entryId',e1,'baseRevisionNo',1)),'draft'),
    (g1,rg,jsonb_build_object('category_id',null,'new_category_name','진료  안내','base_revision_no',null),'공휴일 휴진',false,'new','[]'::jsonb,'draft')) q(id,req,cat,ev,unc,kind,tg,st);
  -- Input guards for edits: exact keys, action, text bounds, target shape, category name bounds.
  for ed in select value from jsonb_array_elements(jsonb_build_array(
    jsonb_build_object('content','x','action','new','target',null),
    jsonb_build_object('content','x','action','new','target',null,'categoryName',null,'extra',1),
    jsonb_build_object('content','','action','new','target',null,'categoryName',null),
    jsonb_build_object('content','   ','action','new','target',null,'categoryName',null),
    jsonb_build_object('content',repeat('가',501),'action','new','target',null,'categoryName',null),
    jsonb_build_object('content','x','action','archive','target',null,'categoryName',null),
    jsonb_build_object('content','x','action','new','target',jsonb_build_object('entryId',e1,'revisionNo',1),'categoryName',null),
    jsonb_build_object('content','x','action','update','target',null,'categoryName',null),
    jsonb_build_object('content','x','action','update','target',jsonb_build_object('entryId',e1,'revisionNo',0),'categoryName',null),
    jsonb_build_object('content','x','action','update','target',jsonb_build_object('entryId',upper(e1::text),'revisionNo',1),'categoryName',null),
    jsonb_build_object('content','x','action','update','target',jsonb_build_object('entryId',e1,'revisionNo',1),'categoryName','이름'),
    jsonb_build_object('content','x','action','new','target',null,'categoryName','  '),
    jsonb_build_object('content',1,'action','new','target',null,'categoryName',null),
    '"edit"'::jsonb)) loop
   if ai_knowledge.approve_review_v2(c,rc,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',c1,'minimumRole','owner','edit',ed))) is distinct from '{"status":"invalid"}'::jsonb then raise exception 'STOP: invalid edit accepted (%)',ed; end if;
  end loop;
  if ai_knowledge.approve_review_v2(c,rc,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',c1,'minimumRole','owner','other',1))) is distinct from '{"status":"invalid"}'::jsonb then raise exception 'STOP: invalid item key accepted'; end if;
  -- Unedited items behave exactly as in v1.
  if ai_knowledge.approve_review_v2(c,rc,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',c1,'minimumRole','owner'))) is distinct from jsonb_build_object('status','not_approvable','reason','uncertain','itemId',c1)
   or ai_knowledge.approve_review_v2(c,rd,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',d1,'minimumRole','owner'))) is distinct from jsonb_build_object('status','not_approvable','reason','kind','itemId',d1)
   -- An edited update may only name an entry this proposal was compared with.
   or ai_knowledge.approve_review_v2(c,rg,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',g1,'minimumRole','owner','edit',jsonb_build_object('content','공휴일 휴진','action','update','target',jsonb_build_object('entryId',e1,'revisionNo',1),'categoryName',null)))) is distinct from jsonb_build_object('status','not_approvable','reason','edit','itemId',g1)
   -- An existing category cannot be renamed through an edit; the same-name new category is still stale.
   or ai_knowledge.approve_review_v2(c,rd,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',d1,'minimumRole','owner','edit',jsonb_build_object('content','일요일 휴진','action','new','target',null,'categoryName','휴무')))) is distinct from jsonb_build_object('status','not_approvable','reason','category','itemId',d1)
   or ai_knowledge.approve_review_v2(c,rg,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',g1,'minimumRole','owner','edit',jsonb_build_object('content','공휴일 휴진','action','new','target',null,'categoryName',null)))) is distinct from jsonb_build_object('status','stale','reason','category','itemId',g1)
   -- Edited text that equals current approved knowledge is still a duplicate.
   or ai_knowledge.approve_review_v2(c,rd,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',d1,'minimumRole','owner','edit',jsonb_build_object('content',E' 평일 오전  9시 진료\n','action','new','target',null,'categoryName',null)))) is distinct from jsonb_build_object('status','stale','reason','duplicate','itemId',d1)
   then raise exception 'STOP: v2 state checks'; end if;
  if exists(select 1 from ai_knowledge.change_requests where status not in ('draft','conflict')) or (select count(*) from ai_knowledge.knowledge_entries where client_id=c)<>1 or exists(select 1 from ai_knowledge.approval_events) then raise exception 'STOP: refused v2 approval wrote'; end if;
  -- Unedited new item in a new category, then unedited update: both as in v1; the other update proposal on e1 becomes stale.
  v:=ai_knowledge.approve_review_v2(c,ra,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',a1,'minimumRole','public')));
  if v is distinct from '{"status":"ok","result":"approved","requestVersion":"2","created":1,"updated":0,"categoriesCreated":1}'::jsonb or (select metadata->>'edited' from ai_knowledge.audit_events where correlation_id=k1) is distinct from '0' then raise exception 'STOP: v2 unedited new (%)',v; end if;
  v:=ai_knowledge.approve_review_v2(c,rb,2,actor,k2,jsonb_build_array(jsonb_build_object('itemId',b1,'minimumRole','public')));
  if v is distinct from '{"status":"ok","result":"approved","requestVersion":"3","created":0,"updated":1,"categoriesCreated":0}'::jsonb
   or ai_knowledge.approve_review_v2(c,rf,1,actor,gen_random_uuid(),jsonb_build_array(jsonb_build_object('itemId',f1,'minimumRole','public'))) is distinct from jsonb_build_object('status','stale','reason','knowledge_changed','itemId',f1)
   -- Edited update that still names the revision the proposal saw is refused (CAS).
   or ai_knowledge.approve_review_v2(c,rf,1,actor,gen_random_uuid(),jsonb_build_array(jsonb_build_object('itemId',f1,'minimumRole','public','edit',jsonb_build_object('content','평일 오전 8시 진료','action','update','target',jsonb_build_object('entryId',e1,'revisionNo',1),'categoryName',null)))) is distinct from jsonb_build_object('status','stale','reason','target','itemId',f1)
   then raise exception 'STOP: v2 unedited update'; end if;
  -- Edited update on the current revision: trimmed text becomes revision 3, title and category unchanged.
  v:=ai_knowledge.approve_review_v2(c,rf,1,actor,k1,jsonb_build_array(jsonb_build_object('itemId',f1,'minimumRole','staff','edit',jsonb_build_object('content',E'  평일 오전 8시 30분 진료 \n','action','update','target',jsonb_build_object('entryId',e1,'revisionNo',2),'categoryName',null))));
  if v is distinct from '{"status":"ok","result":"approved","requestVersion":"2","created":0,"updated":1,"categoriesCreated":0}'::jsonb then raise exception 'STOP: v2 edited update (%)',v; end if;
  if (select k.current_revision_no::text||':'||k.category_id::text||':'||v2.title||':'||v2.content||':'||v2.minimum_role from ai_knowledge.knowledge_entries k join ai_knowledge.knowledge_revisions v2 on v2.entry_id=k.id and v2.revision_no=k.current_revision_no where k.id=e1) is distinct from '3:'||ec::text||':진료 안내:평일 오전 8시 30분 진료:staff'
   or (select content from ai_knowledge.knowledge_revisions where entry_id=e1 and revision_no=2) is distinct from '평일 오전 10시 진료'
   or (select proposed_snapshot#>>'{fact,evidence}' from ai_knowledge.change_items where id=f1) is distinct from '평일 오전 8시 진료'
   or (select metadata from ai_knowledge.audit_events where target_id=rf::text and action='review.proposal.approve') is distinct from '{"fromStatus":"draft","fromVersion":"1","items":1,"created":0,"updated":1,"categoriesCreated":0,"selfApproval":true,"edited":1,"roles":{"staff":1}}'::jsonb
   or (select count(*) from ai_knowledge.approval_events where change_item_id=f1 and result_revision_no=3)<>1 then raise exception 'STOP: v2 edited update side effects'; end if;
  -- Edited uncertain fact as new knowledge in its existing category, though that category changed after the proposal.
  v:=ai_knowledge.approve_review_v2(c,rc,1,actor,gen_random_uuid(),jsonb_build_array(jsonb_build_object('itemId',c1,'minimumRole','public','edit',jsonb_build_object('content','토요일 오후 휴진','action','new','target',null,'categoryName',null))));
  if v is distinct from '{"status":"ok","result":"approved","requestVersion":"2","created":1,"updated":0,"categoriesCreated":0}'::jsonb
   or (select v2.title||':'||v2.content from ai_knowledge.knowledge_entries k join ai_knowledge.knowledge_revisions v2 on v2.entry_id=k.id and v2.revision_no=k.current_revision_no where k.id=md5('review-approve-entry:v1:'||c1::text)::uuid and k.category_id=ec) is distinct from '진료 안내:토요일 오후 휴진' then raise exception 'STOP: v2 edited uncertain (%)',v; end if;
  -- Edited new item with a new category name in place of the proposal's colliding one.
  v:=ai_knowledge.approve_review_v2(c,rg,1,actor,gen_random_uuid(),jsonb_build_array(jsonb_build_object('itemId',g1,'minimumRole','public','edit',jsonb_build_object('content','공휴일 휴진','action','new','target',null,'categoryName','  휴진   안내 '))));
  if v is distinct from '{"status":"ok","result":"approved","requestVersion":"2","created":1,"updated":0,"categoriesCreated":1}'::jsonb
   or not exists(select 1 from ai_knowledge.categories g join ai_knowledge.category_revisions v2 on v2.category_id=g.id and v2.revision_no=g.current_revision_no where g.key='learned:'||md5('휴진 안내') and g.status='active' and v2.name='휴진 안내' and v2.minimum_role='public')
   or (select array_agg(x.content order by x.content) from ai_knowledge.read_approved_entries_v1(c,'public',null,50) x) is distinct from array['공휴일 휴진','주차 가능','토요일 오후 휴진']
   or (select count(*) from ai_knowledge.read_approved_entries_v1(c,'staff',null,50))<>4 then raise exception 'STOP: v2 edited new category (%)',v; end if;
  -- Replay and closed behavior are unchanged; the remaining proposal stays in the queue.
  if ai_knowledge.approve_review_v2(c,rf,1,actor,k1,'[{"itemId":"00000000-0000-4000-8000-000000000001","minimumRole":"owner"}]'::jsonb) is distinct from '{"status":"ok","result":"already_done"}'::jsonb
   or ai_knowledge.approve_review_v2(c,rf,2,actor,gen_random_uuid(),jsonb_build_array(jsonb_build_object('itemId',f1,'minimumRole','public'))) is distinct from '{"status":"closed"}'::jsonb
   or ai_knowledge.approve_review_v1(c,rf,2,actor,gen_random_uuid(),jsonb_build_array(jsonb_build_object('itemId',f1,'minimumRole','public'))) is distinct from '{"status":"closed"}'::jsonb
   or (select array_agg(x.review_id) from ai_knowledge.read_review_queue_v2(c,'proposal',null,null,50) x where x.review_id in (ra,rb,rc,rd,rf,rg)) is distinct from array[rd]
   or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: v2 replay or queue'; end if;
  raise exception 'intentional review approval v2 rollback' using errcode='P0613';
 exception when sqlstate 'P0613' then null;
 end;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_knowledge.audit_events),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.category_revisions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_billing.requests)) into after_rows;
 if before_rows is distinct from after_rows or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: v2 fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 06D-3 SQL PASS' as result,1 as verified_edit_approval_rpc,0 as persistent_fixture_rows;
