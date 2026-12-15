-- Fragment: generated installer only. No existing Auth or billing objects changed.
create schema platform;
revoke all on schema platform from public, anon, authenticated, service_role;
create table platform.clients (
 id text primary key check (id ~ '^[a-z][a-z0-9_]{0,45}$'), display_name text not null check (length(btrim(display_name)) between 1 and 120),
 status text not null default 'draft' check (status in ('draft','provisioning','active','suspended','failed','archived')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version bigint not null default 1 check (version>0)
);
create table platform.client_connections (
 client_id text primary key references platform.clients(id), supabase_project_ref text not null unique check (supabase_project_ref ~ '^[a-z0-9]{1,63}$'),
 supabase_url text not null check (supabase_url='https://'||supabase_project_ref||'.supabase.co'),
 openai_model text not null check (openai_model in ('gpt-6.2-astra','gpt-6.2-sol','gpt-6.1-terra','gpt-6-luna')),
 credential_ref text not null unique check (credential_ref ~ '^[a-z][a-z0-9_]{0,45}$'), config_version bigint not null default 1 check (config_version>0),
 verified_at timestamptz, updated_at timestamptz not null default now()
);
create table platform.client_schema_installations (
 client_id text not null references platform.clients(id), component text not null check (component in ('billing','knowledge')),
 schema_version integer not null check (schema_version>0), state text not null default 'pending' check (state in ('pending','prepared','applied','verified','failed')),
 checksum text check (checksum ~ '^[0-9a-f]{64}$'), verified_at timestamptz, last_error_code text check (last_error_code ~ '^[A-Z0-9_]{1,64}$'),
 updated_at timestamptz not null default now(), primary key(client_id,component), check (state<>'verified' or (verified_at is not null and checksum is not null))
);
create table platform.platform_admins (
 user_id uuid primary key references auth.users(id), status text not null default 'inactive' check (status in ('active','inactive')),
 granted_by uuid references auth.users(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table platform.client_memberships (
 client_id text not null references platform.clients(id), user_id uuid not null references auth.users(id),
 role text not null check(role in ('owner','admin','staff','public')), status text not null default 'inactive' check(status in ('active','inactive')),
 granted_by uuid not null references auth.users(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version bigint not null default 1 check(version>0), primary key(client_id,user_id)
);
create table platform.shared_collections (
 id uuid primary key default gen_random_uuid(), key text not null unique check(length(btrim(key)) between 1 and 120), name text not null check(length(btrim(name)) between 1 and 200),
 status text not null default 'draft' check(status in ('draft','active','archived')), created_by uuid not null references auth.users(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table platform.shared_entries (
 id uuid primary key default gen_random_uuid(), collection_id uuid not null references platform.shared_collections(id), current_revision_no integer check(current_revision_no>0),
 status text not null default 'draft' check(status in ('draft','active','archived')), created_at timestamptz not null default now(), updated_at timestamptz not null default now(), check(status<>'active' or current_revision_no is not null)
);
create table platform.shared_entry_revisions (
 entry_id uuid not null references platform.shared_entries(id), revision_no integer not null check(revision_no>0), minimum_role text not null check(minimum_role in ('owner','admin','staff','public')),
 title text not null check(length(btrim(title)) between 1 and 300), payload jsonb not null check(jsonb_typeof(payload)='object'), approved_by uuid not null references auth.users(id), approved_at timestamptz not null, created_at timestamptz not null default now(), primary key(entry_id,revision_no)
);
alter table platform.shared_entries add constraint shared_entries_revision_fk foreign key(id,current_revision_no) references platform.shared_entry_revisions(entry_id,revision_no);
create table platform.shared_collection_grants (
 collection_id uuid not null references platform.shared_collections(id), client_id text not null references platform.clients(id), minimum_role text not null check(minimum_role in ('owner','admin','staff','public')),
 status text not null default 'inactive' check(status in ('active','inactive')), granted_by uuid not null references auth.users(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now(), primary key(collection_id,client_id)
);
create table platform.audit_events (
 id uuid primary key default gen_random_uuid(), actor_user_id uuid, target_client_id text references platform.clients(id), action text not null check(action ~ '^[a-z][a-z0-9_.-]{0,79}$'),
 target_type text not null, target_id text not null, result text not null check(result in ('success','denied','failed')), correlation_id uuid not null, metadata jsonb not null default '{}'::jsonb check(jsonb_typeof(metadata)='object'), created_at timestamptz not null default now()
);
create index platform_clients_status_idx on platform.clients(status,id);
create index platform_memberships_user_idx on platform.client_memberships(user_id,status,client_id);
create index platform_install_state_idx on platform.client_schema_installations(state,client_id);
create index platform_grants_client_idx on platform.shared_collection_grants(client_id,status);
create index platform_entries_collection_idx on platform.shared_entries(collection_id,status);
create index platform_audit_client_idx on platform.audit_events(target_client_id,created_at desc);
create index platform_audit_actor_idx on platform.audit_events(actor_user_id,created_at desc);
