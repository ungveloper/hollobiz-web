-- STEP 05E-3C-2A | __CLIENT_ID__ | broad proposed scope conflict hints, never semantic identity.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; w text:=c||'_conv_write'; m text:=c||'_match_exec'; g regprocedure:=to_regprocedure('ai_knowledge.check_learning_pending_v1(text,uuid)'); p regprocedure:=to_regprocedure('ai_knowledge.record_learning_draft_v4(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)');
begin
 if current_setting('server_encoding')<>'UTF8' or current_setting('transaction_isolation')<>'read committed' or (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if to_regprocedure('ai_knowledge.learning_scope_keys_v1(jsonb)') is not null or to_regclass('ai_knowledge.learning_pending_scope_idx') is not null or to_regclass('ai_knowledge.learning_pending_scope_unknown_idx') is not null then raise exception 'STOP: already installed or unexpected state'; end if;
 if not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=g and f.prosecdef and f.provolatile='v' and a.rolname=m and f.prosrc=$previous$
declare item record; target jsonb; identity_result jsonb; checked integer:=0;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_request is null then return 'INVALID_INPUT'; end if;
 if not exists(select 1 from ai_knowledge.change_requests r where r.client_id=p_client and r.id=p_request and r.status='draft') then return 'PENDING_REVIEW_REQUIRED'; end if;
 -- Unknown legacy/open shapes cannot be treated as absence of a competing request.
 if exists(select 1 from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id where i.client_id=p_client and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and ((i.proposed_snapshot->>'format'='learning_fact_v3' and jsonb_typeof(i.proposed_snapshot#>'{comparison,targets}')='array' and i.proposed_snapshot#>>'{comparison,kind}' in ('new','duplicate','update','conflict','uncertain')) is not true)) then return 'PENDING_REVIEW_REQUIRED'; end if;
 for item in select i.id,i.proposed_snapshot from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_request and i.status='draft' and i.target_type='entry' loop
  checked:=checked+1;
  if checked>8 then return 'PENDING_REVIEW_REQUIRED'; end if;
  identity_result:=ai_knowledge.find_learning_identity_v1(p_client,item.proposed_snapshot#>>'{fact,evidence}');
  if identity_result->>'status' is distinct from 'ok' then return 'PENDING_REVIEW_REQUIRED'; end if;
  -- Self must appear exactly once. A different pending ID is a conservative review stop,
  -- not a declaration of semantic equality. Includes other items in this request.
  if jsonb_array_length(identity_result->'pending') is distinct from 1 or not exists(select 1 from jsonb_array_elements(identity_result->'pending') q(x) where x->>'itemId'=item.id::text and x->>'requestId'=p_request::text and x->'exact'='true'::jsonb) then return 'PENDING_REVIEW_REQUIRED'; end if;
  if item.proposed_snapshot#>>'{comparison,kind}' in ('new','update') and jsonb_array_length(identity_result->'approved')>0 then return 'PENDING_REVIEW_REQUIRED'; end if;
  if jsonb_array_length(item.proposed_snapshot#>'{comparison,targets}')>8 then return 'PENDING_REVIEW_REQUIRED'; end if;
  for target in select value from jsonb_array_elements(item.proposed_snapshot#>'{comparison,targets}') loop
   if jsonb_typeof(target) is distinct from 'object' or jsonb_typeof(target->'entryId') is distinct from 'string' or target->>'entryId' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then return 'PENDING_REVIEW_REQUIRED'; end if;
   if exists(select 1 from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id where i.client_id=p_client and i.id<>item.id and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and i.proposed_snapshot->>'format'='learning_fact_v3' and ((i.proposed_snapshot#>'{comparison,targets}') @> jsonb_build_array(jsonb_build_object('entryId',target->>'entryId')))) then return 'PENDING_REVIEW_REQUIRED'; end if;
  end loop;
 end loop;
 if checked not between 1 and 8 then return 'PENDING_REVIEW_REQUIRED'; end if;
 return 'CLEAR';
end; $previous$) or not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=p and f.prosecdef and f.provolatile='v' and a.rolname=e and has_function_privilege(w,f.oid,'EXECUTE')) or not has_function_privilege(e,g,'EXECUTE') or has_function_privilege(w,g,'EXECUTE') or not exists(select 1 from pg_index where indexrelid=to_regclass('ai_knowledge.learning_pending_targets_idx') and indisvalid and indisready) then raise exception 'STOP: previous pending guard required'; end if;
 if (select count(*) from pg_roles where rolname in(e,w,m) and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls) and (rolname=w or not rolcanlogin))<>3 or exists(select 1 from pg_auth_members a join pg_roles r on r.oid=a.member where r.rolname in(e,w,m)) or has_schema_privilege(e,'ai_knowledge','CREATE') or has_schema_privilege(w,'ai_knowledge','CREATE') or has_schema_privilege(m,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe roles'; end if;
 if exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.categories) then raise exception 'STOP: existing learning data requires migration review'; end if;
 execute format('grant create on schema ai_knowledge to %I',m);
end; $$;
-- Only proposal category and fact-local attribute references; no raw evidence, value or condition enters a key.
-- A proposed name is a lexical hint, not a resolved UUID. No NFKC, lowercasing or synonym mapping.
create function ai_knowledge.learning_scope_keys_v1(p_snapshot jsonb) returns text[]
language plpgsql immutable strict security invoker set search_path=pg_catalog,pg_temp as $$
declare cat jsonb; attrs jsonb; attr jsonb; label_text text; key_text text; keys text[];
begin
 if jsonb_typeof(p_snapshot) is distinct from 'object' or p_snapshot->>'format' is distinct from 'learning_fact_v3' or octet_length(p_snapshot::text)>65536 then return null; end if;
 cat:=p_snapshot->'category'; attrs:=p_snapshot->'attributes';
 if jsonb_typeof(cat) is distinct from 'object' or jsonb_typeof(attrs) is distinct from 'array' then return null; end if;
 if jsonb_array_length(attrs)>12 or not (cat ?& array['category_id','new_category_name','base_revision_no']) then return null; end if;
 if jsonb_typeof(cat->'category_id')='string' and cat->>'category_id' ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' and cat->'new_category_name'='null'::jsonb and jsonb_typeof(cat->'base_revision_no')='number' and cat->>'base_revision_no' ~ '^[1-9][0-9]{0,9}$' then
  keys:=array[jsonb_build_array('category-id',cat->>'category_id')::text];
 elsif cat->'category_id'='null'::jsonb and cat->'base_revision_no'='null'::jsonb and jsonb_typeof(cat->'new_category_name')='string' then
  label_text:=cat->>'new_category_name';
  if length(label_text) not between 1 and 200 or octet_length(label_text)>800 then return null; end if;
  label_text:=btrim(regexp_replace(normalize(label_text,NFC) collate "C",'[[:space:]]+',' ','g'));
  if label_text='' then return null; end if;
  keys:=array[jsonb_build_array('category-name',label_text)::text];
 else return null;
 end if;
 for attr in select value from jsonb_array_elements(attrs) loop
  if jsonb_typeof(attr) is distinct from 'object' then return null; end if;
  if not (attr ?& array['attribute_id','new_label','base_revision_no']) then return null; end if;
  if jsonb_typeof(attr->'attribute_id')='string' and attr->>'attribute_id' ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' and attr->'new_label'='null'::jsonb and jsonb_typeof(attr->'base_revision_no')='number' and attr->>'base_revision_no' ~ '^[1-9][0-9]{0,9}$' and jsonb_typeof(cat->'category_id')='string' then
   key_text:=jsonb_build_array('attribute-id',attr->>'attribute_id')::text;
  elsif attr->'attribute_id'='null'::jsonb and attr->'base_revision_no'='null'::jsonb and jsonb_typeof(attr->'new_label')='string' then
   label_text:=attr->>'new_label';
   if length(label_text) not between 1 and 200 or octet_length(label_text)>800 then return null; end if;
   label_text:=btrim(regexp_replace(normalize(label_text,NFC) collate "C",'[[:space:]]+',' ','g'));
   if label_text='' then return null; end if;
   key_text:=jsonb_build_array('attribute-name',label_text)::text;
  else return null;
  end if;
  if key_text collate "C"=any(keys) then return null; end if;
  keys:=array_append(keys,key_text);
 end loop;
 return keys;
end; $$;
revoke all on function ai_knowledge.learning_scope_keys_v1(jsonb) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.learning_scope_keys_v1(jsonb) owner to __CLIENT_ID___match_exec;
-- Index maintenance by existing staging executor only. Future approval executor needs explicit pure helper grant.
grant execute on function ai_knowledge.learning_scope_keys_v1(jsonb) to __CLIENT_ID___conv_exec;
create index learning_pending_scope_idx on ai_knowledge.change_items using gin ((ai_knowledge.learning_scope_keys_v1(proposed_snapshot) collate "C")) where status in ('draft','pending','conflict') and target_type='entry' and proposed_snapshot->>'format'='learning_fact_v3';
create index learning_pending_scope_unknown_idx on ai_knowledge.change_items(client_id,change_request_id) where status in ('draft','pending','conflict') and target_type='entry' and proposed_snapshot->>'format'='learning_fact_v3' and ai_knowledge.learning_scope_keys_v1(proposed_snapshot) is null;
-- Same OID, owner and ACL; v4 and its lock order are unchanged. Retain every C-1 check before new scope checks.
create or replace function ai_knowledge.check_learning_pending_v1(p_client text,p_request uuid) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare item record; target jsonb; identity_result jsonb; checked integer:=0; own_keys text[]; other_keys text[]; scanned integer;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_request is null then return 'INVALID_INPUT'; end if;
 if not exists(select 1 from ai_knowledge.change_requests r where r.client_id=p_client and r.id=p_request and r.status='draft') then return 'PENDING_REVIEW_REQUIRED'; end if;
 -- Unknown legacy/open shapes cannot be treated as absence of a competing request.
 if exists(select 1 from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id where i.client_id=p_client and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and ((i.proposed_snapshot->>'format'='learning_fact_v3' and jsonb_typeof(i.proposed_snapshot#>'{comparison,targets}')='array' and i.proposed_snapshot#>>'{comparison,kind}' in ('new','duplicate','update','conflict','uncertain')) is not true)) then return 'PENDING_REVIEW_REQUIRED'; end if;
 for item in select i.id,i.proposed_snapshot from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_request and i.status='draft' and i.target_type='entry' loop
  checked:=checked+1;
  if checked>8 then return 'PENDING_REVIEW_REQUIRED'; end if;
  identity_result:=ai_knowledge.find_learning_identity_v1(p_client,item.proposed_snapshot#>>'{fact,evidence}');
  if identity_result->>'status' is distinct from 'ok' then return 'PENDING_REVIEW_REQUIRED'; end if;
  -- Self must appear exactly once. A different pending ID is a conservative review stop,
  -- not a declaration of semantic equality. Includes other items in this request.
  if jsonb_array_length(identity_result->'pending') is distinct from 1 or not exists(select 1 from jsonb_array_elements(identity_result->'pending') q(x) where x->>'itemId'=item.id::text and x->>'requestId'=p_request::text and x->'exact'='true'::jsonb) then return 'PENDING_REVIEW_REQUIRED'; end if;
  if item.proposed_snapshot#>>'{comparison,kind}' in ('new','update') and jsonb_array_length(identity_result->'approved')>0 then return 'PENDING_REVIEW_REQUIRED'; end if;
  if jsonb_array_length(item.proposed_snapshot#>'{comparison,targets}')>8 then return 'PENDING_REVIEW_REQUIRED'; end if;
  for target in select value from jsonb_array_elements(item.proposed_snapshot#>'{comparison,targets}') loop
   if jsonb_typeof(target) is distinct from 'object' or jsonb_typeof(target->'entryId') is distinct from 'string' or target->>'entryId' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then return 'PENDING_REVIEW_REQUIRED'; end if;
   if exists(select 1 from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id where i.client_id=p_client and i.id<>item.id and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and i.proposed_snapshot->>'format'='learning_fact_v3' and ((i.proposed_snapshot#>'{comparison,targets}') @> jsonb_build_array(jsonb_build_object('entryId',target->>'entryId')))) then return 'PENDING_REVIEW_REQUIRED'; end if;
  end loop;
 end loop;
 if checked not between 1 and 8 then return 'PENDING_REVIEW_REQUIRED'; end if;
 -- Compare broad proposed category/attribute scopes across requests only, never semantic identity. Same-request exact/target checks above remain.
 if exists(select 1 from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id where i.client_id=p_client and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and i.proposed_snapshot->>'format'='learning_fact_v3' and ai_knowledge.learning_scope_keys_v1(i.proposed_snapshot) is null) then return 'PENDING_REVIEW_REQUIRED'; end if;
 for item in select i.id,i.proposed_snapshot from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_request and i.status='draft' and i.target_type='entry' loop
  own_keys:=ai_knowledge.learning_scope_keys_v1(item.proposed_snapshot);
  if own_keys is null then return 'PENDING_REVIEW_REQUIRED'; end if;
  scanned:=0;
  for other_keys in select ai_knowledge.learning_scope_keys_v1(i.proposed_snapshot) from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id where i.client_id=p_client and i.change_request_id<>p_request and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and i.proposed_snapshot->>'format'='learning_fact_v3' and ai_knowledge.learning_scope_keys_v1(i.proposed_snapshot) collate "C" && array[own_keys[1]] collate "C" limit 201 loop
   scanned:=scanned+1;
   if scanned>200 or other_keys is null then return 'PENDING_REVIEW_REQUIRED'; end if;
   -- No attribute is unknown scope, not an assertion of independence. Same attribute is a review stop even when conditions/values differ.
   if cardinality(own_keys)=1 or cardinality(other_keys)=1 or own_keys[2:cardinality(own_keys)] collate "C" && other_keys[2:cardinality(other_keys)] collate "C" then return 'PENDING_REVIEW_REQUIRED'; end if;
  end loop;
 end loop;
 return 'CLEAR';
end; $$;
revoke create on schema ai_knowledge from __CLIENT_ID___match_exec;
-- Verify the exact new boundary and exercise proposed scopes with rollback-only fixtures.
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; w text:=c||'_conv_write'; m text:=c||'_match_exec'; g regprocedure:='ai_knowledge.check_learning_pending_v1(text,uuid)'::regprocedure; f regprocedure:='ai_knowledge.learning_scope_keys_v1(jsonb)'::regprocedure; p regprocedure:='ai_knowledge.record_learning_draft_v4(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure; actor uuid:=gen_random_uuid(); r1 uuid:=gen_random_uuid(); r2 uuid:=gen_random_uuid(); i1 uuid:=gen_random_uuid(); i2 uuid:=gen_random_uuid(); cat_id uuid:=gen_random_uuid(); att_id uuid:=gen_random_uuid(); other_id uuid:=gen_random_uuid(); rid uuid; n integer; s1 jsonb; s2 jsonb; new_s jsonb; baseline bigint;
begin
 if not exists(select 1 from pg_proc a join pg_roles b on b.oid=a.proowner where a.oid=f and not a.prosecdef and a.proisstrict and a.provolatile='i' and b.rolname=m and replace(array_to_string(a.proconfig,';'),' ','')='search_path=pg_catalog,pg_temp') or not exists(select 1 from pg_proc a join pg_roles b on b.oid=a.proowner where a.oid=g and a.prosecdef and a.provolatile='v' and b.rolname=m and position('learning_scope_keys_v1' in a.prosrc)>0) or not has_function_privilege(e,f,'EXECUTE') or not has_function_privilege(e,g,'EXECUTE') or not has_function_privilege(w,p,'EXECUTE') or has_function_privilege(w,f,'EXECUTE') or has_function_privilege(w,g,'EXECUTE') or has_schema_privilege(m,'ai_knowledge','CREATE') or exists(select 1 from pg_proc a cross join lateral aclexplode(coalesce(a.proacl,acldefault('f',a.proowner))) x where a.oid in (f,g) and x.grantee=0 and x.privilege_type='EXECUTE') or exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_knowledge_read',c||'_knowledge_exec',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_budget_executor',c||'_install_inspect',c||'_install_inspector','hollobiz_install_sync_writer','hollobiz_install_sync_executor') and (has_function_privilege(a.oid,f,'EXECUTE') or has_function_privilege(a.oid,g,'EXECUTE'))) then raise exception 'STOP: scope helper grants'; end if;
 if (select count(*) from pg_index where indexrelid in (to_regclass('ai_knowledge.learning_pending_scope_idx'),to_regclass('ai_knowledge.learning_pending_scope_unknown_idx')) and indisvalid and indisready)<>2 then raise exception 'STOP: scope indexes invalid'; end if;
 if ai_knowledge.learning_scope_keys_v1('{}'::jsonb) is not null or ai_knowledge.learning_scope_keys_v1('{"format":"learning_fact_v3","category":{},"attributes":{}}'::jsonb) is not null or ai_knowledge.check_learning_pending_v1(c||'_other',r1) is distinct from 'INVALID_INPUT' then raise exception 'STOP: scope shape/tenant'; end if;
 s1:=jsonb_build_object('format','learning_fact_v3','category',jsonb_build_object('category_id',cat_id,'new_category_name',null,'base_revision_no',1),'attributes',jsonb_build_array(jsonb_build_object('attribute_id',att_id,'new_label',null,'base_revision_no',1)),'fact',jsonb_build_object('evidence','평일 진료 오전 9시'),'comparison',jsonb_build_object('kind','new','targets','[]'::jsonb));
 s2:=jsonb_set(jsonb_set(jsonb_set(s1,'{fact,evidence}','"토요일 오전 10시 진료"'),'{category,base_revision_no}','2'),'{attributes,0,base_revision_no}','2');
 if cardinality(ai_knowledge.learning_scope_keys_v1(s1)) is distinct from 2 or ai_knowledge.learning_scope_keys_v1(s1) is distinct from ai_knowledge.learning_scope_keys_v1(s2) then raise exception 'STOP: UUID scope independent of value and revision'; end if;
 new_s:=jsonb_set(jsonb_set(s1,'{category}',jsonb_build_object('category_id',null,'new_category_name',U&'\1100\1161\0020\1102\1161','base_revision_no',null)),'{attributes}',jsonb_build_array(jsonb_build_object('attribute_id',null,'new_label','진료 시간','base_revision_no',null)));
 if cardinality(ai_knowledge.learning_scope_keys_v1(new_s)) is distinct from 2 or ai_knowledge.learning_scope_keys_v1(new_s) is distinct from ai_knowledge.learning_scope_keys_v1(jsonb_set(jsonb_set(new_s,'{category,new_category_name}',to_jsonb(E'  가\t나 '::text)),'{attributes,0,new_label}',to_jsonb(E'진료\n시간'::text))) then raise exception 'STOP: NFC whitespace scope'; end if;
 if ai_knowledge.learning_scope_keys_v1(jsonb_set(new_s,'{attributes}',jsonb_build_array(new_s#>'{attributes,0}',new_s#>'{attributes,0}'))) is not null then raise exception 'STOP: duplicated attribute key'; end if;
 select count(*) into baseline from ai_billing.requests;
 begin
  insert into ai_knowledge.change_requests(id,client_id,proposed_by,status) values(r1,c,actor,'draft'),(r2,c,actor,'pending');
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(i1,c,r1,'entry','create',s1,'owner','owner','draft',i1);
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'CLEAR' then raise exception 'STOP: single scoped item'; end if;
  rid:=gen_random_uuid();
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(rid,c,r1,'entry','create',s2,'owner','owner','draft',rid);
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'CLEAR' then raise exception 'STOP: distinct evidence within one request remains reviewable'; end if;
  update ai_knowledge.change_items set status='rejected' where id=rid;
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(i2,c,r2,'entry','create',s2,'owner','owner','pending',i2);
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'PENDING_REVIEW_REQUIRED' then raise exception 'STOP: same proposed scope/different wording'; end if;
  update ai_knowledge.change_items set proposed_snapshot=jsonb_set(s2,'{attributes,0,attribute_id}',to_jsonb(other_id)) where id=i2;
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'CLEAR' then raise exception 'STOP: distinct attribute UUID'; end if;
  update ai_knowledge.change_items set proposed_snapshot=jsonb_set(s2,'{attributes}','[]'::jsonb) where id=i2;
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'PENDING_REVIEW_REQUIRED' then raise exception 'STOP: broad unknown attribute scope'; end if;
  update ai_knowledge.change_items set proposed_snapshot=s2,status='rejected' where id=i2;
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'CLEAR' then raise exception 'STOP: terminal item'; end if;
  update ai_knowledge.change_items set status='pending' where id=i2;
  update ai_knowledge.change_requests set status='cancelled' where id=r2;
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'CLEAR' then raise exception 'STOP: terminal parent'; end if;
  update ai_knowledge.change_requests set status='pending' where id=r2;
  update ai_knowledge.change_items set proposed_snapshot=s2-'category' where id=i2;
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'PENDING_REVIEW_REQUIRED' then raise exception 'STOP: unknown scope must not be a miss'; end if;
  update ai_knowledge.change_items set proposed_snapshot=new_s where id=i1;
  update ai_knowledge.change_items set proposed_snapshot=jsonb_set(jsonb_set(new_s,'{fact,evidence}','"다른 문장"'),'{category,new_category_name}',to_jsonb(E'가\t나'::text)) where id=i2;
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'PENDING_REVIEW_REQUIRED' then raise exception 'STOP: proposed name collision'; end if;
  update ai_knowledge.change_items set proposed_snapshot=s1 where id=i1;
  update ai_knowledge.change_items set status='rejected' where id=i2;
  for n in 1..201 loop
   rid:=gen_random_uuid();
   insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(rid,c,r2,'entry','create',jsonb_set(jsonb_set(s2,'{attributes,0,attribute_id}',to_jsonb(other_id)),'{fact,evidence}',to_jsonb('scope overflow '||n)),'owner','owner','pending',rid);
  end loop;
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'PENDING_REVIEW_REQUIRED' then raise exception 'STOP: scope overflow must not be a miss'; end if;
  raise exception 'intentional scope fixture rollback' using errcode='P05C4';
 exception when sqlstate 'P05C4' then null;
 end;
 if exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) or baseline<>(select count(*) from ai_billing.requests) then raise exception 'STOP: persistent scope fixture'; end if;
end; $$;
-- Verify the actual v4 wrapper with a billing-backed valid source and different wording in the same proposed scope.
do $$
declare c constant text:='__CLIENT_ID__'; a uuid; b uuid; b2 uuid; cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); msg uuid:=gen_random_uuid(); blocker uuid:=gen_random_uuid(); bi uuid:=gen_random_uuid(); v text; before_rows jsonb; after_rows jsonb; entries jsonb:='[]'::jsonb; catalog jsonb:='{"categories":[],"attributes":[]}'::jsonb; plan jsonb; comparison jsonb;
begin
 comparison:=jsonb_build_object('kind','new','targets','[]'::jsonb,'exactDuplicateIds','[]'::jsonb,'normalizedDuplicateIds','[]'::jsonb,'snapshotFingerprint',repeat('a',64));
 plan:=jsonb_build_object('intent','learning','proposals',jsonb_build_array(jsonb_build_object('category_id',null,'new_category_name','Scope verification','base_revision_no',null,'evidence','verification','attributes','[]'::jsonb,'facts',jsonb_build_array(jsonb_build_object('evidence','verification','suggested_minimum_role','owner','uncertain',false,'comparison',comparison)))));
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.approval_events)) into before_rows;
 select x.actor_user_id,x.request_id,y.request_id into a,b,b2 from ai_billing.requests x join ai_billing.requests y on y.client_id=x.client_id and y.actor_user_id=x.actor_user_id and y.request_id<>x.request_id where x.client_id=c and x.status='completed' and y.status='completed' and x.cost_status in ('estimated','unavailable') and y.cost_status in ('estimated','unavailable') and not exists(select 1 from ai_knowledge.conversation_messages z where z.billing_request_id in(x.request_id,y.request_id)) and not exists(select 1 from ai_knowledge.change_requests z where z.structure_billing_request_id in(x.request_id,y.request_id)) limit 1;
 if b is null and c in ('hollobiz','cheongmaek') then raise exception 'STOP: unused settled billing pair missing; review'; end if;
 if b is not null then
  begin
   v:=ai_knowledge.record_completed_turn_v1(c,a,cv,u,msg,'verification input','verification output','learning',b);
   if v is distinct from 'SAVED' then raise exception 'STOP: scope source probe'; end if;
   insert into ai_knowledge.change_requests(id,client_id,proposed_by,status) values(blocker,c,a,'pending');
   insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(bi,c,blocker,'entry','create',jsonb_build_object('format','learning_fact_v3','category',jsonb_build_object('category_id',null,'new_category_name','Scope verification','base_revision_no',null),'attributes','[]'::jsonb,'fact',jsonb_build_object('evidence','different wording'),'comparison',comparison),'owner','owner','pending',bi);
   v:=ai_knowledge.record_learning_draft_v4(c,a,cv,u,b,b2,plan,entries,catalog);
   if v is distinct from 'PENDING_REVIEW_REQUIRED' or exists(select 1 from ai_knowledge.change_requests where id=u) or exists(select 1 from ai_knowledge.change_items where change_request_id=u) then raise exception 'STOP: scope v4 atomic rollback (%)',v; end if;
   update ai_knowledge.change_items set status='rejected' where id=bi;
   v:=ai_knowledge.record_learning_draft_v4(c,a,cv,u,b,b2,plan,entries,catalog);
   if v is distinct from 'SAVED' or (select count(*) from ai_knowledge.change_items where change_request_id=u and status='draft' and proposed_minimum_role='owner' and required_approval_role='owner' and proposed_snapshot->>'format'='learning_fact_v3')<>1 then raise exception 'STOP: scope v4 positive (%)',v; end if;
   if ai_knowledge.record_learning_draft_v4(c,a,cv,u,b,b2,plan,entries,catalog) is distinct from 'ALREADY_SAVED' then raise exception 'STOP: scope v4 replay'; end if;
   raise exception 'intentional scope v4 rollback' using errcode='P05C5';
  exception when sqlstate 'P05C5' then null;
  end;
 else
  raise notice 'Fresh install: scope v4 positive billing-backed probe deferred';
 end if;
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.approval_events)) into after_rows;
 if before_rows is distinct from after_rows or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: persistent scope v4 fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 05E-3C-2A SQL PASS' as result,(select count(*) from ai_knowledge.change_requests) as change_requests,(select count(*) from ai_knowledge.change_items) as change_items,2 as verified_indexes;
