-- STEP 04-02B-2A | __CLIENT_ID__ | Render locally; contains sensitive SCRAM verifier.
-- Stop all app instances. Run whole batch once in the matching project.
begin isolation level read committed;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; w text:=c||'_billing_writer'; e text:=c||'_budget_executor'; m text:=c||'_budget_manager';
begin
 if c not in ('hollobiz','cheongmaek') or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1)
 or (select count(*) from ai_knowledge.tenant_identity)<>1
 or to_regprocedure('ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)') is null
 or to_regprocedure('ai_billing.finalize_request(uuid,text,text,text,text,text,text,bigint,bigint,bigint,bigint,text,jsonb,text)') is null
 or not exists(select 1 from pg_roles where rolname=w and rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
 or exists(select 1 from pg_roles where rolname in (e,m)) or to_regclass('ai_billing.budget_change_events') is not null
 or to_regprocedure('ai_billing.set_monthly_budget(text,date,bigint,bigint,uuid)') is not null
 then raise exception 'STOP: wrong project or already installed'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_billing:budget:v1:'||c,0));
 if exists(select 1 from ai_billing.monthly_budgets where client_id<>c) or exists(select 1 from ai_billing.requests where client_id<>c)
 or has_table_privilege(w,'ai_billing.monthly_budgets','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,'ai_billing.monthly_budgets','INSERT,UPDATE,REFERENCES')
 or (select count(*) from pg_class where oid in ('ai_billing.requests'::regclass,'ai_billing.monthly_budgets'::regclass) and relrowsecurity)<>2 then raise exception 'STOP: unexpected existing permissions or tenant'; end if;
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',m);
 execute format('grant %I to %I',e,current_user);
 execute format('grant usage,create on schema ai_billing to %I',e);
 execute format('grant usage on schema ai_billing to %I',m);
 execute format('grant select on ai_billing.monthly_budgets to %I',e);
 execute format('grant insert (client_id,month_start,limit_nano_usd), update (limit_nano_usd,updated_at) on ai_billing.monthly_budgets to %I',e);
 execute format('create policy budget_manager_read on ai_billing.monthly_budgets for select to %I using(client_id=%L)',e,c);
 execute format('create policy budget_manager_insert on ai_billing.monthly_budgets for insert to %I with check(client_id=%L)',e,c);
 execute format('create policy budget_manager_update on ai_billing.monthly_budgets for update to %I using(client_id=%L) with check(client_id=%L)',e,c,c);
end; $$;
create table ai_billing.budget_change_events (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'),
 month_start date not null check(isfinite(month_start) and extract(day from month_start)=1), actor_user_id uuid not null,
 previous_nano_usd bigint check(previous_nano_usd>=0), new_nano_usd bigint not null check(new_nano_usd>=0),
 created_at timestamptz not null default clock_timestamp()
);
alter table ai_billing.budget_change_events enable row level security;
revoke all on ai_billing.budget_change_events from public,anon,authenticated,service_role;
do $$
begin
 execute format('grant insert (client_id,month_start,actor_user_id,previous_nano_usd,new_nano_usd) on ai_billing.budget_change_events to %I','__CLIENT_ID___budget_executor');
 execute format('create policy budget_audit_insert on ai_billing.budget_change_events for insert to %I with check(client_id=%L)','__CLIENT_ID___budget_executor','__CLIENT_ID__');
end; $$;
-- Only the independent budget manager can execute. Never modify requests or delete budgets.
create function ai_billing.set_monthly_budget(p_client text,p_month date,p_expected bigint,p_limit bigint,p_actor uuid)
returns text language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
declare old_limit bigint; m date;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_month is null or p_limit is null or p_limit<0 or p_limit>1000000000000000 or p_limit%10000000<>0 or p_expected<0 then return 'INVALID_INPUT'; end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'READ COMMITTED required'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_billing:budget:v1:'||p_client,0));
 m:=date_trunc('month',transaction_timestamp() at time zone 'Asia/Seoul')::date;
 if p_month is distinct from m then return 'MONTH_CHANGED'; end if;
 select limit_nano_usd into old_limit from ai_billing.monthly_budgets where client_id=p_client and month_start=m;
 if old_limit is distinct from p_expected then return 'STALE_BUDGET'; end if;
 if old_limit is not distinct from p_limit then return 'OK'; end if;
 insert into ai_billing.monthly_budgets(client_id,month_start,limit_nano_usd) values(p_client,m,p_limit)
 on conflict(client_id,month_start) do update set limit_nano_usd=excluded.limit_nano_usd,updated_at=clock_timestamp();
 insert into ai_billing.budget_change_events(client_id,month_start,actor_user_id,previous_nano_usd,new_nano_usd) values(p_client,m,p_actor,old_limit,p_limit);
 return 'OK';
end; $$;
do $$
declare c constant text:='__CLIENT_ID__'; w text:=c||'_billing_writer'; e text:=c||'_budget_executor'; m text:=c||'_budget_manager'; b text:=c||'_billing_executor';
 f regprocedure:='ai_billing.set_monthly_budget(text,date,bigint,bigint,uuid)'::regprocedure; r text; t text;
begin
 execute format('revoke all on function %s from public,anon,authenticated,service_role,%I,%I',f,w,b);
 execute format('grant execute on function %s to %I',f,m);
 execute format('alter function %s owner to %I',f,e);
 execute format('revoke create on schema ai_billing from %I',e);
 execute format('alter role %I login password %L',m,'__SCRAM_VERIFIER__');
 if not has_function_privilege(m,f,'EXECUTE') or has_schema_privilege(m,'ai_billing','CREATE') or has_schema_privilege(e,'ai_billing','CREATE')
 or exists(select 1 from pg_auth_members a join pg_roles pr on pr.oid=a.member where pr.rolname in (m,e))
 or not exists(select 1 from pg_proc p join pg_roles pr on pr.oid=p.proowner where p.oid=f and p.prosecdef and pr.rolname=e and not pr.rolcanlogin and not pr.rolbypassrls)
 or has_function_privilege(m,'ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)','EXECUTE')
 or has_function_privilege(m,'ai_billing.finalize_request(uuid,text,text,text,text,text,text,bigint,bigint,bigint,bigint,text,jsonb,text)','EXECUTE') then raise exception 'STOP: incorrect management role'; end if;
 foreach r in array array['anon','authenticated','service_role',w,b] loop
  if has_function_privilege(r,f,'EXECUTE') then raise exception 'STOP: unexpected setter access'; end if;
 end loop;
 foreach t in array array['ai_billing.requests','ai_billing.monthly_budgets','ai_billing.budget_change_events'] loop
  if has_table_privilege(m,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(m,t,'SELECT,INSERT,UPDATE,REFERENCES') then raise exception 'STOP: direct manager access'; end if;
 end loop;
 if has_table_privilege(e,'ai_billing.requests','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,'ai_billing.requests','SELECT,INSERT,UPDATE,REFERENCES') then raise exception 'STOP: budget executor ledger access'; end if;
end; $$;
-- Test actual setter as trusted installer, using an intentionally rolled-back subtransaction.
do $$
declare c constant text:='__CLIENT_ID__'; m date:=date_trunc('month',transaction_timestamp() at time zone 'Asia/Seoul')::date; old_limit bigint; test_limit bigint; actor uuid:=gen_random_uuid();
begin
 select limit_nano_usd into old_limit from ai_billing.monthly_budgets where client_id=c and month_start=m;
 test_limit:=case when old_limit=0 then 10000000 else 0 end;
 begin
  if ai_billing.set_monthly_budget('foreign',m,old_limit,test_limit,actor)<>'INVALID_INPUT' or ai_billing.set_monthly_budget(c,m,old_limit,1,actor)<>'INVALID_INPUT' or ai_billing.set_monthly_budget(c,(m-interval '1 month')::date,old_limit,test_limit,actor)<>'MONTH_CHANGED' then raise exception 'STOP: input guard'; end if;
  if ai_billing.set_monthly_budget(c,m,old_limit,test_limit,actor)<>'OK' then raise exception 'STOP: save'; end if;
  if (select limit_nano_usd from ai_billing.monthly_budgets where client_id=c and month_start=m) is distinct from test_limit or (select count(*) from ai_billing.budget_change_events where actor_user_id=actor and previous_nano_usd is not distinct from old_limit and new_nano_usd=test_limit)<>1 then raise exception 'STOP: save/audit'; end if;
  if ai_billing.set_monthly_budget(c,m,old_limit,test_limit,actor)<>'STALE_BUDGET' then raise exception 'STOP: stale'; end if;
  if ai_billing.set_monthly_budget(c,m,test_limit,test_limit,actor)<>'OK' then raise exception 'STOP: duplicate'; end if;
  if (select count(*) from ai_billing.budget_change_events where actor_user_id=actor)<>1 then raise exception 'STOP: stale or duplicate'; end if;
  raise exception 'intentional rollback' using errcode='P042A';
 exception when sqlstate 'P042A' then null;
 end;
 if exists(select 1 from ai_billing.budget_change_events) or (select limit_nano_usd from ai_billing.monthly_budgets where client_id=c and month_start=m) is distinct from old_limit then raise exception 'STOP: rollback failed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 04-02B-2A SQL PASS' as result,(select count(*) from ai_billing.budget_change_events) as audit_count;
