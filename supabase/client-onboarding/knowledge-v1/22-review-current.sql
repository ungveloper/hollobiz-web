-- STEP 06B-2B-2A | __CLIENT_ID__ | selected current revision comparison, read-only.
-- Only references from a stored open proposal; no arbitrary target lookup or mutation.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_compare_exec'; w text:=c||'_conv_write'; d text:=c||'_detail_exec';
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if exists(select 1 from pg_roles where rolname=e) or to_regprocedure('ai_knowledge.read_review_current_v1(text,uuid,bigint)') is not null or exists(select 1 from pg_policies where schemaname='ai_knowledge' and policyname='review_current_read') then raise exception 'STOP: unexpected current comparison state'; end if;
 if not exists(select 1 from pg_roles where rolname=w and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname=w) or has_schema_privilege(w,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe existing writer'; end if;
 if not exists(select 1 from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.read_review_detail_v1(text,text,uuid,bigint)') and a.rolname=d and p.prosecdef and p.provolatile='s' and 'row_security=on'=any(p.proconfig) and p.prosrc=$detail$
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
end; $detail$ and not (a.rolcanlogin or a.rolsuper or a.rolcreatedb or a.rolcreaterole or a.rolinherit or a.rolreplication or a.rolbypassrls) and has_function_privilege(w,p.oid,'EXECUTE')) then raise exception 'STOP: existing detail boundary required'; end if;
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: existing writer direct access'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||c,0));
 lock table ai_knowledge.change_requests,ai_knowledge.change_items,ai_knowledge.categories,ai_knowledge.category_revisions,ai_knowledge.attribute_definitions,ai_knowledge.attribute_revisions,ai_knowledge.knowledge_entries,ai_knowledge.knowledge_revisions,ai_knowledge.knowledge_relations,ai_knowledge.relation_revisions in share row exclusive mode;
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('grant %I to %I',e,current_user);
 execute format('grant usage,create on schema ai_knowledge to %I',e);
 execute format('create policy review_current_read on ai_knowledge.change_requests for select to %I using(client_id=%L and status in (''draft'',''pending'',''conflict''))',e,c);
 execute format('create policy review_current_read on ai_knowledge.change_items for select to %I using(client_id=%L and exists(select 1 from ai_knowledge.change_requests r where r.client_id=change_items.client_id and r.id=change_items.change_request_id and r.status in (''draft'',''pending'',''conflict'')))',e,c);
 execute format('create policy review_current_read on ai_knowledge.categories for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_current_read on ai_knowledge.category_revisions for select to %I using(client_id=%L and exists(select 1 from ai_knowledge.categories b where b.client_id=category_revisions.client_id and b.id=category_revisions.category_id and b.current_revision_no=category_revisions.revision_no))',e,c);
 execute format('create policy review_current_read on ai_knowledge.attribute_definitions for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_current_read on ai_knowledge.attribute_revisions for select to %I using(client_id=%L and exists(select 1 from ai_knowledge.attribute_definitions b where b.client_id=attribute_revisions.client_id and b.id=attribute_revisions.attribute_id and b.current_revision_no=attribute_revisions.revision_no))',e,c);
 execute format('create policy review_current_read on ai_knowledge.knowledge_entries for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_current_read on ai_knowledge.knowledge_revisions for select to %I using(client_id=%L and exists(select 1 from ai_knowledge.knowledge_entries b where b.client_id=knowledge_revisions.client_id and b.id=knowledge_revisions.entry_id and b.current_revision_no=knowledge_revisions.revision_no))',e,c);
 execute format('create policy review_current_read on ai_knowledge.knowledge_relations for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_current_read on ai_knowledge.relation_revisions for select to %I using(client_id=%L and exists(select 1 from ai_knowledge.knowledge_relations b where b.client_id=relation_revisions.client_id and b.id=relation_revisions.relation_id and b.current_revision_no=relation_revisions.revision_no))',e,c);
end; $$;
grant select(client_id,id,status,version) on ai_knowledge.change_requests to __CLIENT_ID___compare_exec;
grant select(client_id,id,change_request_id,target_type,target_id,operation,base_revision_no,proposed_snapshot,status) on ai_knowledge.change_items to __CLIENT_ID___compare_exec;
grant select(client_id,id,parent_id,key,current_revision_no,status) on ai_knowledge.categories to __CLIENT_ID___compare_exec;
grant select(client_id,category_id,revision_no,name,description,minimum_role) on ai_knowledge.category_revisions to __CLIENT_ID___compare_exec;
grant select(client_id,id,category_id,key,current_revision_no,status) on ai_knowledge.attribute_definitions to __CLIENT_ID___compare_exec;
grant select(client_id,attribute_id,revision_no,label,data_type,validation_rules,minimum_role) on ai_knowledge.attribute_revisions to __CLIENT_ID___compare_exec;
grant select(client_id,id,category_id,current_revision_no,status) on ai_knowledge.knowledge_entries to __CLIENT_ID___compare_exec;
grant select(client_id,entry_id,revision_no,title,content,attributes,minimum_role) on ai_knowledge.knowledge_revisions to __CLIENT_ID___compare_exec;
grant select(client_id,id,from_entry_id,to_entry_id,relation_type,current_revision_no,status) on ai_knowledge.knowledge_relations to __CLIENT_ID___compare_exec;
grant select(client_id,relation_id,revision_no,minimum_role,metadata) on ai_knowledge.relation_revisions to __CLIENT_ID___compare_exec;
-- Direct role/status, not effective ancestor permission. Same revision is not semantic equality or approval eligibility.
create function ai_knowledge.read_review_current_v1(p_client text,p_review_id uuid,p_version bigint) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare r record; i record; ref jsonb; refs jsonb; out_items jsonb:='[]'::jsonb; out_refs jsonb; current_data jsonb; result jsonb; typ text; tid uuid; base_no integer; current_no integer; local_state text; direct_role text; comparison_state text; n bigint; total_refs integer:=0; item_bytes bigint; ref_mode text; seen uuid[];
begin
 if p_client is distinct from '__CLIENT_ID__' or p_review_id is null or p_version is null or p_version<=0 then return '{"status":"invalid"}'::jsonb; end if;
 select q.version into r from ai_knowledge.change_requests q where q.client_id=p_client and q.id=p_review_id and q.status in ('draft','pending','conflict');
 if not found then return '{"status":"not_found"}'::jsonb; end if;
 if r.version is distinct from p_version then return '{"status":"stale"}'::jsonb; end if;
 select count(*) into n from (select q.id from ai_knowledge.change_items q where q.client_id=p_client and q.change_request_id=p_review_id limit 51) bounded;
 if n>50 then return '{"status":"too_large"}'::jsonb; end if;
 if n=0 then return '{"status":"invalid"}'::jsonb; end if;
 select sum(octet_length(q.proposed_snapshot::text)::bigint) into item_bytes from ai_knowledge.change_items q where q.client_id=p_client and q.change_request_id=p_review_id;
 if item_bytes is null or item_bytes>196608 then return '{"status":"too_large"}'::jsonb; end if;
 for i in select q.id,q.target_type,q.target_id,q.operation,q.base_revision_no,q.proposed_snapshot from ai_knowledge.change_items q where q.client_id=p_client and q.change_request_id=p_review_id order by q.id loop
  refs:='[]'::jsonb;out_refs:='[]'::jsonb;seen:='{}'::uuid[];ref_mode:='no_reference';
  if i.proposed_snapshot->>'format'='learning_fact_v3' then
   if i.target_type<>'entry' or i.operation<>'create' or i.target_id is not null or i.base_revision_no is not null or jsonb_typeof(i.proposed_snapshot#>'{comparison,targets}') is distinct from 'array' or (i.proposed_snapshot#>>'{comparison,kind}' in ('new','duplicate','update','conflict','uncertain')) is not true then return '{"status":"invalid"}'::jsonb; end if;
   refs:=i.proposed_snapshot#>'{comparison,targets}';ref_mode:='learning_targets';
   if jsonb_array_length(refs)>8 then return '{"status":"too_large"}'::jsonb; end if;
  elsif i.target_id is not null and i.base_revision_no is not null then
   refs:=jsonb_build_array(jsonb_build_object('entryId',i.target_id,'baseRevisionNo',i.base_revision_no));ref_mode:='direct';
  elsif i.target_id is not null or i.base_revision_no is not null or i.operation<>'create' then return '{"status":"invalid"}'::jsonb;
  end if;
  typ:=i.target_type;
  for ref in select value from jsonb_array_elements(refs) loop
   if jsonb_typeof(ref) is distinct from 'object' then return '{"status":"invalid"}'::jsonb; end if;
   if (select count(*) from jsonb_object_keys(ref))<>2 or jsonb_typeof(ref->'entryId') is distinct from 'string' or (ref->>'entryId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') is not true or jsonb_typeof(ref->'baseRevisionNo') is distinct from 'number' or (ref->>'baseRevisionNo' ~ '^[1-9][0-9]{0,9}$') is not true then return '{"status":"invalid"}'::jsonb; end if;
   if (ref->>'baseRevisionNo')::bigint>2147483647 then return '{"status":"invalid"}'::jsonb; end if;
   tid:=(ref->>'entryId')::uuid;base_no:=(ref->>'baseRevisionNo')::integer;
   if tid=any(seen) then return '{"status":"invalid"}'::jsonb; end if;
   seen:=array_append(seen,tid);total_refs:=total_refs+1;
   if total_refs>100 then return '{"status":"too_large"}'::jsonb; end if;
   current_data:=null;current_no:=null;local_state:=null;direct_role:=null;
   if typ='category' then
    select b.current_revision_no,b.status,v.minimum_role,case when v.revision_no is null then null else jsonb_build_object('parentId',b.parent_id,'key',b.key,'name',v.name,'description',v.description) end into current_no,local_state,direct_role,current_data from ai_knowledge.categories b left join ai_knowledge.category_revisions v on v.client_id=b.client_id and v.category_id=b.id and v.revision_no=b.current_revision_no where b.client_id=p_client and b.id=tid;
   elsif typ='attribute' then
    select b.current_revision_no,b.status,v.minimum_role,case when v.revision_no is null then null else jsonb_build_object('categoryId',b.category_id,'key',b.key,'label',v.label,'dataType',v.data_type,'validationRules',v.validation_rules) end into current_no,local_state,direct_role,current_data from ai_knowledge.attribute_definitions b left join ai_knowledge.attribute_revisions v on v.client_id=b.client_id and v.attribute_id=b.id and v.revision_no=b.current_revision_no where b.client_id=p_client and b.id=tid;
   elsif typ='entry' then
    select b.current_revision_no,b.status,v.minimum_role,case when v.revision_no is null then null else jsonb_build_object('categoryId',b.category_id,'title',v.title,'content',v.content,'attributes',v.attributes) end into current_no,local_state,direct_role,current_data from ai_knowledge.knowledge_entries b left join ai_knowledge.knowledge_revisions v on v.client_id=b.client_id and v.entry_id=b.id and v.revision_no=b.current_revision_no where b.client_id=p_client and b.id=tid;
   elsif typ='relation' then
    select b.current_revision_no,b.status,v.minimum_role,case when v.revision_no is null then null else jsonb_build_object('fromEntryId',b.from_entry_id,'toEntryId',b.to_entry_id,'relationType',b.relation_type,'metadata',v.metadata) end into current_no,local_state,direct_role,current_data from ai_knowledge.knowledge_relations b left join ai_knowledge.relation_revisions v on v.client_id=b.client_id and v.relation_id=b.id and v.revision_no=b.current_revision_no where b.client_id=p_client and b.id=tid;
   else return '{"status":"invalid"}'::jsonb; end if;
   if local_state is null then comparison_state:='missing';
   elsif current_no is not null and (current_data is null or direct_role is null) then return '{"status":"invalid"}'::jsonb;
   elsif local_state='archived' then comparison_state:='archived';
   elsif local_state='draft' then comparison_state:='draft';
   elsif current_no is null then return '{"status":"invalid"}'::jsonb;
   elsif current_no=base_no then comparison_state:='same_revision';
   else comparison_state:='revision_changed'; end if;
   if coalesce(octet_length(current_data::text),0)>65536 then return '{"status":"too_large"}'::jsonb; end if;
   out_refs:=out_refs||jsonb_build_array(jsonb_build_object('targetType',typ,'targetId',tid,'baseRevisionNo',base_no,'currentRevisionNo',current_no,'localStatus',local_state,'directMinimumRole',direct_role,'comparisonStatus',comparison_state,'lastApprovedSnapshot',current_data));
   if octet_length(out_refs::text)>262144 then return '{"status":"too_large"}'::jsonb; end if;
  end loop;
  out_items:=out_items||jsonb_build_array(jsonb_build_object('itemId',i.id,'referenceMode',ref_mode,'targets',out_refs));
  if octet_length(out_items::text)>262144 then return '{"status":"too_large"}'::jsonb; end if;
 end loop;
 if jsonb_array_length(out_items) is distinct from n then return '{"status":"invalid"}'::jsonb; end if;
 result:=jsonb_build_object('status','ok','reviewId',p_review_id,'requestVersion',p_version::text,'coverage','stored_references_only','items',out_items);
 if octet_length(result::text)>262144 then return '{"status":"too_large"}'::jsonb; end if;
 return result;
end; $$;
revoke all on function ai_knowledge.read_review_current_v1(text,uuid,bigint) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.read_review_current_v1(text,uuid,bigint) owner to __CLIENT_ID___compare_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___compare_exec;
grant execute on function ai_knowledge.read_review_current_v1(text,uuid,bigint) to __CLIENT_ID___conv_write;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_compare_exec'; w text:=c||'_conv_write'; d text:=c||'_detail_exec'; q text:=c||'_review_exec'; f regprocedure:='ai_knowledge.read_review_current_v1(text,uuid,bigint)'::regprocedure;
 actor uuid:=gen_random_uuid(); cat uuid:=gen_random_uuid(); attr uuid:=gen_random_uuid(); ent uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); rel uuid:=gen_random_uuid(); missing uuid:=gen_random_uuid(); draft uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); closed_id uuid:=gen_random_uuid(); aid uuid:=gen_random_uuid(); bound_id uuid:=gen_random_uuid(); refs_fixture jsonb; v bigint:=9007199254740993; result jsonb; before_rows jsonb; after_rows jsonb;
begin
 if not exists(select 1 from pg_roles where rolname=e and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members g join pg_roles p on p.oid=g.member where p.rolname=e) or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(e,n.oid,'USAGE,CREATE')) then raise exception 'STOP: unsafe comparison executor'; end if;
 if not exists(select 1 from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid=f and a.rolname=e and p.prosecdef and p.provolatile='s' and 'row_security=on'=any(p.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(p.proconfig) z(x)))) or not has_function_privilege(w,f,'EXECUTE') or exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) g where p.oid=f and g.privilege_type='EXECUTE' and (g.grantee not in (p.proowner,(select oid from pg_roles where rolname=w)) or (g.grantee<>p.proowner and g.is_grantable))) or has_function_privilege(q,f,'EXECUTE') or has_function_privilege(d,f,'EXECUTE') then raise exception 'STOP: comparison function grants'; end if;
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(e,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,x.oid,'INSERT,UPDATE,REFERENCES') or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: direct or mutation grants'; end if;
 if exists(select 1 from pg_attribute k join pg_class x on x.oid=k.attrelid join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and k.attnum>0 and not k.attisdropped and has_column_privilege(e,x.oid,k.attnum,'SELECT') is distinct from (case x.relname when 'change_requests' then k.attname in ('client_id','id','status','version') when 'change_items' then k.attname in ('client_id','id','change_request_id','target_type','target_id','operation','base_revision_no','proposed_snapshot','status') when 'categories' then k.attname in ('client_id','id','parent_id','key','current_revision_no','status') when 'category_revisions' then k.attname in ('client_id','category_id','revision_no','name','description','minimum_role') when 'attribute_definitions' then k.attname in ('client_id','id','category_id','key','current_revision_no','status') when 'attribute_revisions' then k.attname in ('client_id','attribute_id','revision_no','label','data_type','validation_rules','minimum_role') when 'knowledge_entries' then k.attname in ('client_id','id','category_id','current_revision_no','status') when 'knowledge_revisions' then k.attname in ('client_id','entry_id','revision_no','title','content','attributes','minimum_role') when 'knowledge_relations' then k.attname in ('client_id','id','from_entry_id','to_entry_id','relation_type','current_revision_no','status') when 'relation_revisions' then k.attname in ('client_id','relation_id','revision_no','minimum_role','metadata') else false end)) then raise exception 'STOP: comparison column allowlist'; end if;
 if (select count(*) from pg_policy p where p.polname='review_current_read' and p.polcmd='r' and p.polroles=array[(select oid from pg_roles where rolname=e)] and p.polrelid in(to_regclass('ai_knowledge.change_requests'),to_regclass('ai_knowledge.change_items'),to_regclass('ai_knowledge.categories'),to_regclass('ai_knowledge.category_revisions'),to_regclass('ai_knowledge.attribute_definitions'),to_regclass('ai_knowledge.attribute_revisions'),to_regclass('ai_knowledge.knowledge_entries'),to_regclass('ai_knowledge.knowledge_revisions'),to_regclass('ai_knowledge.knowledge_relations'),to_regclass('ai_knowledge.relation_revisions')))<>10 then raise exception 'STOP: comparison select policies'; end if;
 select jsonb_build_array((select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.category_revisions),(select count(*) from ai_knowledge.attribute_definitions),(select count(*) from ai_knowledge.attribute_revisions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_knowledge.knowledge_relations),(select count(*) from ai_knowledge.relation_revisions),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.audit_events), (select count(*) from ai_billing.requests)) into before_rows;
 begin
  insert into ai_knowledge.categories(id,client_id,key) values(cat,c,'fixture_'||cat::text);
  insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(c,cat,1,'Fixture category','owner',actor,now());
  update ai_knowledge.categories set status='active',current_revision_no=1 where id=cat and client_id=c;
  insert into ai_knowledge.attribute_definitions(id,client_id,category_id,key) values(attr,c,cat,'fixture');
  insert into ai_knowledge.attribute_revisions(client_id,attribute_id,revision_no,label,data_type,minimum_role,approved_by,approved_at) values(c,attr,1,'Attribute','text','staff',actor,now());
  update ai_knowledge.attribute_definitions set status='archived',current_revision_no=1 where id=attr and client_id=c;
  insert into ai_knowledge.knowledge_entries(id,client_id,category_id) values(ent,c,cat),(other,c,cat),(draft,c,cat);
  insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,ent,1,'Old','history not returned','staff',actor,now()),(c,ent,2,'New','최신 원문','owner',actor,now()),(c,other,1,'Other','Other','public',actor,now());
  update ai_knowledge.knowledge_entries set status='active',current_revision_no=case when id=ent then 2 else 1 end where client_id=c and id in (ent,other);
  insert into ai_knowledge.knowledge_relations(id,client_id,from_entry_id,to_entry_id,relation_type) values(rel,c,ent,other,'fixture');
  insert into ai_knowledge.relation_revisions(client_id,relation_id,revision_no,minimum_role,approved_by,approved_at) values(c,rel,1,'admin',actor,now());
  update ai_knowledge.knowledge_relations set status='active',current_revision_no=1 where client_id=c and id=rel;
  insert into ai_knowledge.change_requests(id,client_id,proposed_by,status,version) values(rid,c,actor,'conflict',v),(closed_id,c,actor,'approved',1);
  insert into ai_knowledge.change_items(client_id,change_request_id,target_type,target_id,operation,base_revision_no,proposed_snapshot,proposed_minimum_role,required_approval_role,idempotency_key) values(c,rid,'category',cat,'update',1,'{}','owner','owner',gen_random_uuid()),(c,rid,'attribute',attr,'restore',1,'{}','owner','owner',gen_random_uuid()),(c,rid,'entry',ent,'update',1,'{}','owner','owner',gen_random_uuid()),(c,rid,'relation',rel,'archive',1,'{}','owner','owner',gen_random_uuid()),(c,rid,'entry',missing,'update',1,'{}','owner','owner',gen_random_uuid()),(c,rid,'entry',draft,'update',1,'{}','owner','owner',gen_random_uuid()),(c,rid,'entry',null,'create',null,'{}','owner','owner',gen_random_uuid());
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,idempotency_key) values(aid,c,rid,'entry','create',jsonb_build_object('format','learning_fact_v3','comparison',jsonb_build_object('kind','duplicate','targets',jsonb_build_array(jsonb_build_object('entryId',ent,'baseRevisionNo',1),jsonb_build_object('entryId',other,'baseRevisionNo',1)))),'owner','owner',gen_random_uuid());
  result:=ai_knowledge.read_review_current_v1(c,rid,v);
  if result->>'status' is distinct from 'ok' or result->>'requestVersion' is distinct from v::text or result->>'coverage' is distinct from 'stored_references_only' or jsonb_array_length(result->'items') is distinct from 8 then raise exception 'STOP: current comparison contract'; end if;
  if not exists(select 1 from jsonb_array_elements(result->'items') a(x) cross join lateral jsonb_array_elements(a.x->'targets') b(y) where b.y->>'targetId'=cat::text and b.y->>'comparisonStatus'='same_revision' and b.y#>>'{lastApprovedSnapshot,name}'='Fixture category') or not exists(select 1 from jsonb_array_elements(result->'items') a(x) cross join lateral jsonb_array_elements(a.x->'targets') b(y) where b.y->>'targetId'=attr::text and b.y->>'comparisonStatus'='archived') or not exists(select 1 from jsonb_array_elements(result->'items') a(x) cross join lateral jsonb_array_elements(a.x->'targets') b(y) where b.y->>'targetId'=rel::text and b.y->>'comparisonStatus'='same_revision' and b.y#>>'{lastApprovedSnapshot,fromEntryId}'=ent::text) then raise exception 'STOP: category/attribute/relation current pointers'; end if;
  if not exists(select 1 from jsonb_array_elements(result->'items') a(x) cross join lateral jsonb_array_elements(a.x->'targets') b(y) where a.x->>'itemId'=aid::text and a.x->>'referenceMode'='learning_targets' and b.y->>'targetId'=ent::text and b.y->>'comparisonStatus'='revision_changed' and b.y->>'directMinimumRole'='owner' and b.y->>'currentRevisionNo'='2' and b.y#>>'{lastApprovedSnapshot,content}'='최신 원문') or strpos(result::text,'history not returned')>0 or (select jsonb_array_length(x->'targets') from jsonb_array_elements(result->'items') a(x) where x->>'itemId'=aid::text) is distinct from 2 then raise exception 'STOP: learning references or old revision leak'; end if;
  if not exists(select 1 from jsonb_array_elements(result->'items') a(x) cross join lateral jsonb_array_elements(a.x->'targets') b(y) where b.y->>'targetId'=missing::text and b.y->>'comparisonStatus'='missing' and b.y->'lastApprovedSnapshot'='null'::jsonb) or not exists(select 1 from jsonb_array_elements(result->'items') a(x) cross join lateral jsonb_array_elements(a.x->'targets') b(y) where b.y->>'targetId'=draft::text and b.y->>'comparisonStatus'='draft' and b.y->'currentRevisionNo'='null'::jsonb) or not exists(select 1 from jsonb_array_elements(result->'items') a(x) where x->>'referenceMode'='no_reference' and x->'targets'='[]'::jsonb) then raise exception 'STOP: missing/draft/no-reference distinction'; end if;
  if ai_knowledge.read_review_current_v1(c,rid,v-1) is distinct from '{"status":"stale"}'::jsonb or ai_knowledge.read_review_current_v1(c,closed_id,1) is distinct from '{"status":"not_found"}'::jsonb or ai_knowledge.read_review_current_v1(c||'_other',rid,v) is distinct from '{"status":"invalid"}'::jsonb or ai_knowledge.read_review_current_v1(c,rid,null) is distinct from '{"status":"invalid"}'::jsonb then raise exception 'STOP: comparison selection/version guards'; end if;
  update ai_knowledge.change_items set proposed_snapshot=jsonb_set(proposed_snapshot,'{comparison,targets,0,baseRevisionNo}','"bad"') where client_id=c and id=aid;
  if ai_knowledge.read_review_current_v1(c,rid,v) is distinct from '{"status":"invalid"}'::jsonb then raise exception 'STOP: malformed learning reference accepted'; end if;
  update ai_knowledge.change_items set proposed_snapshot=jsonb_build_object('content',repeat('x',196609)) where client_id=c and id=aid;
  if ai_knowledge.read_review_current_v1(c,rid,v) is distinct from '{"status":"too_large"}'::jsonb then raise exception 'STOP: proposal byte limit'; end if;
  update ai_knowledge.change_items set proposed_snapshot='{}' where client_id=c and id=aid;
  update ai_knowledge.knowledge_revisions set content=repeat('x',65537) where client_id=c and entry_id=ent and revision_no=2;
  if ai_knowledge.read_review_current_v1(c,rid,v) is distinct from '{"status":"too_large"}'::jsonb then raise exception 'STOP: current snapshot byte limit'; end if;
  update ai_knowledge.knowledge_revisions set content='최신 원문' where client_id=c and entry_id=ent and revision_no=2;
  insert into ai_knowledge.change_items(client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,idempotency_key) select c,rid,'entry','create','{}','owner','owner',gen_random_uuid() from generate_series(1,42);
  result:=ai_knowledge.read_review_current_v1(c,rid,v);
  if result->>'status' is distinct from 'ok' or jsonb_array_length(result->'items') is distinct from 50 then raise exception 'STOP: 50 complete comparison items'; end if;
  insert into ai_knowledge.change_items(client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,idempotency_key) values(c,rid,'entry','create','{}','owner','owner',gen_random_uuid());
  if ai_knowledge.read_review_current_v1(c,rid,v) is distinct from '{"status":"too_large"}'::jsonb then raise exception 'STOP: item limit'; end if;
  insert into ai_knowledge.change_requests(id,client_id,proposed_by,status,version) values(bound_id,c,actor,'draft',1);
  select jsonb_agg(jsonb_build_object('entryId',gen_random_uuid(),'baseRevisionNo',1)) into refs_fixture from generate_series(1,8);
  insert into ai_knowledge.change_items(client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,idempotency_key) select c,bound_id,'entry','create',jsonb_build_object('format','learning_fact_v3','comparison',jsonb_build_object('kind','uncertain','targets',refs_fixture)),'owner','owner',gen_random_uuid() from generate_series(1,12);
  insert into ai_knowledge.change_items(client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,idempotency_key) values(c,bound_id,'entry','create',jsonb_build_object('format','learning_fact_v3','comparison',jsonb_build_object('kind','uncertain','targets',jsonb_build_array(refs_fixture->0,refs_fixture->1,refs_fixture->2,refs_fixture->3))),'owner','owner',gen_random_uuid());
  result:=ai_knowledge.read_review_current_v1(c,bound_id,1);
  if result->>'status' is distinct from 'ok' or (select sum(jsonb_array_length(x->'targets')) from jsonb_array_elements(result->'items') a(x)) is distinct from 100::bigint then raise exception 'STOP: 100 complete references'; end if;
  insert into ai_knowledge.change_items(client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,idempotency_key) values(c,bound_id,'entry','create',jsonb_build_object('format','learning_fact_v3','comparison',jsonb_build_object('kind','uncertain','targets',jsonb_build_array(refs_fixture->0))),'owner','owner',gen_random_uuid());
  if ai_knowledge.read_review_current_v1(c,bound_id,1) is distinct from '{"status":"too_large"}'::jsonb then raise exception 'STOP: total reference limit'; end if;
  raise exception 'intentional current comparison rollback' using errcode='P0622';
 exception when sqlstate 'P0622' then null;
 end;
 select jsonb_build_array((select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.category_revisions),(select count(*) from ai_knowledge.attribute_definitions),(select count(*) from ai_knowledge.attribute_revisions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_knowledge.knowledge_relations),(select count(*) from ai_knowledge.relation_revisions),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.audit_events), (select count(*) from ai_billing.requests)) into after_rows;
 if before_rows is distinct from after_rows or ai_knowledge.read_review_current_v1(c,rid,v) is distinct from '{"status":"not_found"}'::jsonb or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: comparison fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 06B-2B-2A SQL PASS' as result,1 as verified_review_current_rpc,0 as persistent_fixture_rows;
