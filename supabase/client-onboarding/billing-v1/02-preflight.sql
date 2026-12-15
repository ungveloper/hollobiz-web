-- Run as SQL Editor administrator on EACH project, before enabling LOGIN.
-- Read-only audit: review unexpected grants; do not automatically revoke PUBLIC grants.
-- CASE guards relation-specific ACL functions against planner predicate reordering.
select r.rolname as role_name,
       r.rolcanlogin as can_login,
       r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls as elevated_flags,
       (select count(*) from pg_auth_members m where m.member = r.oid) as membership_count,
       (select relrowsecurity from pg_class where oid = 'ai_billing.requests'::regclass) as rls_enabled,
       (select count(*) from pg_policies p where schemaname = 'ai_billing' and tablename = 'requests' and r.rolname = any(p.roles)) as policy_count,
       (select count(*) from pg_roles a where a.rolname in ('anon', 'authenticated', 'service_role') and
          (has_schema_privilege(a.oid, 'ai_billing', 'USAGE, CREATE') or has_table_privilege(a.oid, 'ai_billing.requests', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') or has_any_column_privilege(a.oid, 'ai_billing.requests', 'SELECT, INSERT, UPDATE, REFERENCES'))) as api_role_grants,
       has_database_privilege(r.oid, current_database(), 'CREATE') as can_create_schema,
       coalesce((select jsonb_agg(n.nspname order by n.nspname)
           from pg_namespace n where n.nspname !~ '^pg_' and n.nspname <> 'information_schema' and has_schema_privilege(r.oid, n.oid, 'CREATE')), '[]'::jsonb) as writable_schemas,
       coalesce((select jsonb_agg(format('%I.%I', n.nspname, c.relname) order by n.nspname, c.relname)
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
             and c.relkind in ('r','p','v','m','f') and c.oid <> 'ai_billing.requests'::regclass
             and has_schema_privilege(r.oid, n.oid, 'USAGE')
             and case when c.relkind in ('r','p','v','m','f') then
                 (has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') or has_any_column_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
                 else false end), '[]'::jsonb) as other_relation_grants,
       coalesce((select jsonb_agg(format('%I.%I', n.nspname, c.relname) order by n.nspname, c.relname)
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname !~ '^pg_' and n.nspname <> 'information_schema' and c.relkind = 'S'
             and has_schema_privilege(r.oid, n.oid, 'USAGE')
             and case when c.relkind = 'S' then
                 has_sequence_privilege(r.oid, c.oid, 'USAGE, SELECT, UPDATE')
                 else false end), '[]'::jsonb) as sequence_grants,
       coalesce((select jsonb_agg(format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) order by n.nspname, p.proname)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where p.prosecdef and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
             and has_schema_privilege(r.oid, n.oid, 'USAGE') and has_function_privilege(r.oid, p.oid, 'EXECUTE')), '[]'::jsonb) as security_definer_review
from pg_roles r
where r.rolname ~ '^[a-z][a-z0-9_-]{0,47}_billing_writer$'
order by r.rolname;
