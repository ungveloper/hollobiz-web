-- STEP 05E-3B-1 | __CLIENT_ID__ | indexed lexical candidates, never a novelty decision.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_knowledge_exec'; r text:=c||'_knowledge_read'; p regprocedure:=to_regprocedure('ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)');
begin
 if current_setting('server_encoding')<>'UTF8' or (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if to_regprocedure('ai_knowledge.learning_search_tokens_v1(text,boolean)') is not null or to_regprocedure('ai_knowledge.search_learning_candidates_v1(text,text,text,integer)') is not null or to_regclass('ai_knowledge.learning_search_gin_idx') is not null or to_regclass('ai_knowledge.learning_search_oversize_idx') is not null then raise exception 'STOP: already installed or unexpected state'; end if;
 if to_regprocedure('ai_knowledge.find_learning_identity_v1(text,text)') is null or not exists(select 1 from pg_index where indexrelid=to_regclass('ai_knowledge.learning_identity_revision_idx') and indisvalid and indisready) or not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=p and f.prosecdef and a.rolname=e) or not has_function_privilege(r,p,'EXECUTE') then raise exception 'STOP: previous boundaries required'; end if;
 if (select count(*) from pg_roles where rolname in (e,r) and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls) and (rolname=r or not rolcanlogin))<>2 or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname in (e,r)) or has_schema_privilege(e,'ai_knowledge','CREATE') or has_schema_privilege(r,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe knowledge roles'; end if;
 if exists(select 1 from ai_knowledge.categories) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) then raise exception 'STOP: existing learning data requires migration review'; end if;
 execute format('grant create on schema ai_knowledge to %I',e);
end; $$;
-- Korean syllable bigrams (and document unigrams), ASCII words; NFC only, no semantic equality.
-- Prefix namespaces isolate Hangul tokens and ASCII words. Long ASCII words use a digest as a hint only.
create function ai_knowledge.learning_search_tokens_v1(p_text text,p_query boolean) returns text[]
language sql immutable strict parallel safe set search_path=pg_catalog,pg_temp as $$
 with words as (
  select m.parts[1] as word from regexp_matches(normalize(p_text,NFC) collate "C",'[가-힣]+|[A-Za-z0-9]+','g') as m(parts)
 ), tokens as (
  select case when length(word)>128 then 'h:'||md5(lower(word collate "C")) else 'a:'||lower(word collate "C") end as token from words where word collate "C" ~ '^[A-Za-z0-9]'
  union all
  select 'k2:'||substr(word,g.pos,2) from words cross join lateral generate_series(1,length(word)-1) as g(pos) where word collate "C" ~ '^[가-힣]'
  union all
  select 'k1:'||substr(word,g.pos,1) from words cross join lateral generate_series(1,length(word)) as g(pos) where word collate "C" ~ '^[가-힣]' and (not p_query or length(word)=1)
 ), distinct_tokens as (select distinct token collate "C" as token from tokens)
 select coalesce(array_agg(token order by token),'{}'::text[]) from distinct_tokens;
$$;
revoke all on function ai_knowledge.learning_search_tokens_v1(text,boolean) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.learning_search_tokens_v1(text,boolean) owner to __CLIENT_ID___knowledge_exec;
-- Approved-revision insert executor needs only the pure token function for index maintenance in future.
-- No new write roles or grants; STEP 06 must explicitly grant it to its dedicated approval executor.
create index learning_search_gin_idx on ai_knowledge.knowledge_revisions using gin (ai_knowledge.learning_search_tokens_v1(title||' '||content,false)) where octet_length(title)+octet_length(content)<=65536;
create index learning_search_oversize_idx on ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no) where octet_length(title)+octet_length(content)>65536;
-- Trusted server supplies live role; no browser grant. Return bounded identifiers, not content or draft text.
create function ai_knowledge.search_learning_candidates_v1(p_client text,p_role text,p_query text,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare tokens text[]; result_rows jsonb; total integer; oversized boolean;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_role is null or p_role not in ('public','staff','admin','owner') or p_query is null or length(p_query) not between 1 and 500 or octet_length(p_query)>2000 or p_limit is null or p_limit not between 1 and 50 then return jsonb_build_object('status','invalid','coverage','candidate_only'); end if;
 tokens:=ai_knowledge.learning_search_tokens_v1(p_query,true);
 if cardinality(tokens) not between 1 and 64 then return jsonb_build_object('status','unsupported_query','coverage','candidate_only'); end if;
 with recursive allowed(id,depth) as (
  select c.id,1 from ai_knowledge.categories c join ai_knowledge.category_revisions cr on cr.client_id=c.client_id and cr.category_id=c.id and cr.revision_no=c.current_revision_no
  where c.client_id=p_client and c.parent_id is null and c.status='active' and cr.approved_at is not null and array_position(array['public','staff','admin','owner'],cr.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
  union all
  select c.id,a.depth+1 from allowed a join ai_knowledge.categories c on c.parent_id=a.id and c.client_id=p_client join ai_knowledge.category_revisions cr on cr.client_id=c.client_id and cr.category_id=c.id and cr.revision_no=c.current_revision_no
  where a.depth<128 and c.status='active' and cr.approved_at is not null and array_position(array['public','staff','admin','owner'],cr.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
 ), eligible as not materialized (
  select k.id,k.category_id,kr.revision_no,kr.title,kr.content from ai_knowledge.knowledge_revisions kr join ai_knowledge.knowledge_entries k on k.client_id=kr.client_id and k.id=kr.entry_id and k.current_revision_no=kr.revision_no join allowed a on a.id=k.category_id
  where kr.client_id=p_client and k.status='active' and kr.approved_at is not null and array_position(array['public','staff','admin','owner'],kr.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
 ), candidates as materialized (
  select id,category_id,revision_no,title,content from eligible where octet_length(title)+octet_length(content)<=65536 and ai_knowledge.learning_search_tokens_v1(title||' '||content,false) && tokens limit 201
 ), counts as (select count(*)::integer as n from candidates), scored_tokens as materialized (
  select id,category_id,revision_no,ai_knowledge.learning_search_tokens_v1(title||' '||content,false) as document_tokens,ai_knowledge.learning_search_tokens_v1(title,false) as heading_tokens from candidates where (select n from counts)<=200
 ), ranked as (
  select id,category_id,revision_no,(select count(*)::integer from unnest(tokens) t(token) where t.token=any(document_tokens)) as hits,
  (select count(*)::integer from unnest(tokens) t(token) where t.token=any(heading_tokens)) as title_hits from scored_tokens
 ), top_rows as (select * from ranked order by hits desc,title_hits desc,id limit p_limit)
 select (select n from counts),exists(select 1 from eligible where octet_length(title)+octet_length(content)>65536),coalesce((select jsonb_agg(jsonb_build_object('entryId',id,'categoryId',category_id,'revisionNo',revision_no,'matchedTokens',hits,'titleTokens',title_hits) order by hits desc,title_hits desc,id) from top_rows),'[]'::jsonb) into total,oversized,result_rows;
 if oversized then return jsonb_build_object('status','unsupported_documents','coverage','candidate_only'); end if;
 if total>200 then return jsonb_build_object('status','overflow','coverage','candidate_only'); end if;
 return jsonb_build_object('status','ok','coverage','candidate_only','candidateCount',total,'truncated',total>p_limit,'queryTokenCount',cardinality(tokens),'candidates',result_rows);
end; $$;
revoke all on function ai_knowledge.search_learning_candidates_v1(text,text,text,integer) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.search_learning_candidates_v1(text,text,text,integer) owner to __CLIENT_ID___knowledge_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___knowledge_exec;
grant execute on function ai_knowledge.search_learning_candidates_v1(text,text,text,integer) to __CLIENT_ID___knowledge_read;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_knowledge_exec'; r text:=c||'_knowledge_read'; p regprocedure:='ai_knowledge.search_learning_candidates_v1(text,text,text,integer)'::regprocedure; f regprocedure:='ai_knowledge.learning_search_tokens_v1(text,boolean)'::regprocedure; cat uuid:=gen_random_uuid(); privatecat uuid:=gen_random_uuid(); childcat uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); k uuid; first_id uuid; old_id uuid; hidden_id uuid; private_id uuid; archived_id uuid; large_id uuid; i integer; v jsonb; baseline bigint; probe_start timestamptz; probe_ms numeric; plan_json json;
begin
 if not has_function_privilege(r,p,'EXECUTE') or has_function_privilege(r,f,'EXECUTE') or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_conv_write',c||'_conv_exec',c||'_match_exec',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_budget_executor',c||'_install_inspect',c||'_install_inspector','hollobiz_install_sync_writer','hollobiz_install_sync_executor') and (has_function_privilege(a.oid,p,'EXECUTE') or has_function_privilege(a.oid,f,'EXECUTE'))) or not exists(select 1 from pg_proc a join pg_roles b on b.oid=a.proowner where a.oid=p and a.prosecdef and a.provolatile='s' and b.rolname=e) or (select count(*) from pg_index where indexrelid in ('ai_knowledge.learning_search_gin_idx'::regclass,'ai_knowledge.learning_search_oversize_idx'::regclass) and indisvalid and indisready)<>2 then raise exception 'STOP: search grants or indexes'; end if;
 if ai_knowledge.learning_search_tokens_v1('진료시간 09:00',true) is distinct from array['a:00','a:09','k2:료시','k2:시간','k2:진료']::text[] or ai_knowledge.learning_search_tokens_v1(U&'\1100\1161\1102\1161',true) is distinct from array['k2:가나']::text[] or not (ai_knowledge.learning_search_tokens_v1('진료시간',false) @> array['k1:진','k2:료시']::text[]) then raise exception 'STOP: tokenizer contract'; end if;
 if ai_knowledge.search_learning_candidates_v1(c||'_other','owner','진료',10)->>'status' is distinct from 'invalid' or ai_knowledge.search_learning_candidates_v1(c,'platform_admin','진료',10)->>'status' is distinct from 'invalid' or ai_knowledge.search_learning_candidates_v1(c,'owner','!!!',10)->>'status' is distinct from 'unsupported_query' or ai_knowledge.search_learning_candidates_v1(c,'owner','진료',10)->>'candidateCount' is distinct from '0' then raise exception 'STOP: query boundary'; end if;
 select count(*) into baseline from ai_billing.requests;
 begin
  insert into ai_knowledge.categories(id,client_id,key,parent_id) values(cat,c,'search_public',null),(privatecat,c,'search_owner',null),(childcat,c,'search_child',privatecat);
  insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(c,cat,1,'Public','public',actor,now()),(c,privatecat,1,'Owner','owner',actor,now()),(c,childcat,1,'Child','public',actor,now());
  update ai_knowledge.categories set status='active',current_revision_no=1 where id in (cat,privatecat,childcat);
  -- 1000 unrelated entries plus targeted rows; never persist the fixtures.
  insert into ai_knowledge.knowledge_entries(id,client_id,category_id) select gen_random_uuid(),c,cat from generate_series(1,1000);
  insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) select c,id,1,'기타 업무','일반 자료 '||id::text,'public',actor,now() from ai_knowledge.knowledge_entries where client_id=c;
  update ai_knowledge.knowledge_entries set status='active',current_revision_no=1 where client_id=c;
  for i in 1..6 loop
   k:=gen_random_uuid();
   insert into ai_knowledge.knowledge_entries(id,client_id,category_id) values(k,c,case when i=4 then childcat else cat end);
   insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,k,1,case when i=1 then '진료시간' else '안내' end,case when i=1 then '진료 시간은 09:00' when i=2 then '진료시간은 10:00' else '진료시간 안내' end,case when i=3 then 'admin' else 'public' end,actor,now());
   if i=5 then old_id:=k; insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,k,2,'변경','다른 자료','public',actor,now()); end if;
   if i=1 then first_id:=k; end if; if i=3 then private_id:=k; end if; if i=4 then hidden_id:=k; end if; if i=6 then archived_id:=k; end if;
   update ai_knowledge.knowledge_entries set status=case when i=6 then 'archived' else 'active' end,current_revision_no=case when i=5 then 2 else 1 end where id=k;
  end loop;
  probe_start:=clock_timestamp(); v:=ai_knowledge.search_learning_candidates_v1(c,'public','진료시간',1); probe_ms:=round(extract(epoch from clock_timestamp()-probe_start)*1000,3);
  if v->>'status' is distinct from 'ok' or v->>'coverage' is distinct from 'candidate_only' or v->>'candidateCount' is distinct from '2' or v->>'truncated' is distinct from 'true' or jsonb_array_length(v->'candidates')<>1 or v#>>'{candidates,0,titleTokens}' is distinct from '3' then raise exception 'STOP: public rank or coverage'; end if;
  v:=ai_knowledge.search_learning_candidates_v1(c,'public','진료 시간',10);
  if v->>'candidateCount' is distinct from '2' then raise exception 'STOP: Korean spacing'; end if;
  v:=ai_knowledge.search_learning_candidates_v1(c,'public','09:00',10);
  if v->>'candidateCount' is distinct from '2' or v#>>'{candidates,0,entryId}' is distinct from first_id::text or v#>>'{candidates,0,matchedTokens}' is distinct from '2' then raise exception 'STOP: numeric hint ranking'; end if;
  v:=ai_knowledge.search_learning_candidates_v1(c,'owner','진료시간',10);
  if v->>'candidateCount' is distinct from '4' or v->>'truncated' is distinct from 'false' or not exists(select 1 from jsonb_array_elements(v->'candidates') x where x->>'entryId'=private_id::text) or not exists(select 1 from jsonb_array_elements(v->'candidates') x where x->>'entryId'=hidden_id::text) or exists(select 1 from jsonb_array_elements(v->'candidates') x where x->>'entryId' in (old_id::text,archived_id::text)) then raise exception 'STOP: owner visibility/current revision'; end if;
  if ai_knowledge.search_learning_candidates_v1(c,'staff','진료시간',10)->>'candidateCount' is distinct from '2' or ai_knowledge.search_learning_candidates_v1(c,'admin','진료시간',10)->>'candidateCount' is distinct from '3' or ai_knowledge.search_learning_candidates_v1(c,'owner','일반 자료',10)->>'status' is distinct from 'overflow' or ai_knowledge.search_learning_candidates_v1(c,'owner','zzzzunknown',10)->>'candidateCount' is distinct from '0' then raise exception 'STOP: role, overflow or miss'; end if;
  -- Diagnostic only: optimizer choice for the indexed expression, not the RLS function's plan.
  execute 'explain (analyze, buffers, format json) select entry_id from ai_knowledge.knowledge_revisions where octet_length(title)+octet_length(content)<=65536 and ai_knowledge.learning_search_tokens_v1(title||'' ''||content,false) && array[''k2:진료'']::text[]' into plan_json;
  raise notice 'STEP 05E-3B-1 synthetic search (1006 entries): % ms; direct expression plan: %',probe_ms,plan_json;
  large_id:=gen_random_uuid(); insert into ai_knowledge.knowledge_entries(id,client_id,category_id) values(large_id,c,privatecat);
  insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,large_id,1,'Large',repeat('x',65537),'owner',actor,now());
  update ai_knowledge.knowledge_entries set status='active',current_revision_no=1 where id=large_id;
  if ai_knowledge.search_learning_candidates_v1(c,'owner','진료시간',10)->>'status' is distinct from 'unsupported_documents' or ai_knowledge.search_learning_candidates_v1(c,'public','진료시간',10)->>'candidateCount' is distinct from '2' then raise exception 'STOP: oversized visibility'; end if;
  raise exception 'intentional candidate search rollback' using errcode='P05B3';
 exception when sqlstate 'P05B3' then null;
 end;
 if exists(select 1 from ai_knowledge.categories) or exists(select 1 from ai_knowledge.category_revisions) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.knowledge_revisions) or exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) or baseline<>(select count(*) from ai_billing.requests) or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: persistent probe rows or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 05E-3B-1 SQL PASS' as result,(select count(*) from ai_knowledge.knowledge_entries) as knowledge_entries,2 as verified_indexes;
