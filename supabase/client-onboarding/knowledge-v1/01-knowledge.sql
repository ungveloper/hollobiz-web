-- Fragment: generated installer only. Fixed tenant and default-deny RLS.
create schema ai_knowledge;
revoke all on schema ai_knowledge from public, anon, authenticated, service_role;
create table ai_knowledge.tenant_identity (
 client_id text primary key check(client_id='__CLIENT_ID__'), schema_version integer not null check(schema_version=1), installed_at timestamptz not null default now(), migration_checksum text not null check(migration_checksum ~ '^[0-9a-f]{64}$')
);
insert into ai_knowledge.tenant_identity(client_id,schema_version,migration_checksum) values('__CLIENT_ID__',1,'__KNOWLEDGE_HASH__');
create table ai_knowledge.conversations (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'), actor_user_id uuid not null,
 mode text not null check(mode in ('question','learning','auto')), status text not null default 'active' check(status in ('active','archived')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(client_id,id)
);
create table ai_knowledge.conversation_messages (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'), conversation_id uuid not null, seq bigint not null check(seq>0),
 role text not null check(role in ('user','assistant')), content text not null check(length(content)>0), billing_request_id uuid references ai_billing.requests(request_id), created_at timestamptz not null default now(),
 unique(client_id,id), unique(client_id,conversation_id,seq), unique(client_id,conversation_id,id), foreign key(client_id,conversation_id) references ai_knowledge.conversations(client_id,id)
);
-- Existing billing table has a globally unique request UUID; enforce its tenant without altering it.
create function ai_knowledge.check_message_billing_tenant() returns trigger language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
 if new.billing_request_id is not null and not exists(select 1 from ai_billing.requests r where r.request_id=new.billing_request_id and r.client_id=new.client_id) then raise exception 'Billing tenant mismatch' using errcode='23503'; end if;
 return new;
end; $$;
create trigger message_billing_tenant before insert or update of billing_request_id,client_id on ai_knowledge.conversation_messages for each row execute function ai_knowledge.check_message_billing_tenant();
create table ai_knowledge.categories (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'), parent_id uuid, key text not null check(length(btrim(key)) between 1 and 120),
 current_revision_no integer check(current_revision_no>0), status text not null default 'draft' check(status in ('draft','active','archived')), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(client_id,id), unique(client_id,key), foreign key(client_id,parent_id) references ai_knowledge.categories(client_id,id), check(parent_id is null or parent_id<>id), check(status<>'active' or current_revision_no is not null)
);
create table ai_knowledge.category_revisions (
 client_id text not null check(client_id='__CLIENT_ID__'), category_id uuid not null, revision_no integer not null check(revision_no>0), name text not null check(length(btrim(name)) between 1 and 200), description text,
 minimum_role text not null check(minimum_role in ('owner','admin','staff','public')), approved_by uuid not null, approved_at timestamptz not null,
 primary key(client_id,category_id,revision_no), foreign key(client_id,category_id) references ai_knowledge.categories(client_id,id)
);
alter table ai_knowledge.categories add constraint categories_revision_fk foreign key(client_id,id,current_revision_no) references ai_knowledge.category_revisions(client_id,category_id,revision_no);
create table ai_knowledge.attribute_definitions (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'), category_id uuid not null, key text not null check(length(btrim(key)) between 1 and 120),
 current_revision_no integer check(current_revision_no>0), status text not null default 'draft' check(status in ('draft','active','archived')), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(client_id,id), unique(client_id,category_id,key), foreign key(client_id,category_id) references ai_knowledge.categories(client_id,id), check(status<>'active' or current_revision_no is not null)
);
create table ai_knowledge.attribute_revisions (
 client_id text not null check(client_id='__CLIENT_ID__'), attribute_id uuid not null, revision_no integer not null check(revision_no>0), label text not null check(length(btrim(label)) between 1 and 200),
 data_type text not null check(data_type in ('text','number','boolean','date','datetime','enum','json','reference')), validation_rules jsonb not null default '{}'::jsonb check(jsonb_typeof(validation_rules)='object'),
 minimum_role text not null check(minimum_role in ('owner','admin','staff','public')), approved_by uuid not null, approved_at timestamptz not null,
 primary key(client_id,attribute_id,revision_no), foreign key(client_id,attribute_id) references ai_knowledge.attribute_definitions(client_id,id)
);
alter table ai_knowledge.attribute_definitions add constraint attributes_revision_fk foreign key(client_id,id,current_revision_no) references ai_knowledge.attribute_revisions(client_id,attribute_id,revision_no);
create table ai_knowledge.knowledge_entries (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'), category_id uuid not null, current_revision_no integer check(current_revision_no>0), status text not null default 'draft' check(status in ('draft','active','archived')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(client_id,id), foreign key(client_id,category_id) references ai_knowledge.categories(client_id,id), check(status<>'active' or current_revision_no is not null)
);
create table ai_knowledge.knowledge_revisions (
 client_id text not null check(client_id='__CLIENT_ID__'), entry_id uuid not null, revision_no integer not null check(revision_no>0), title text not null check(length(btrim(title)) between 1 and 300), content text not null,
 attributes jsonb not null default '{}'::jsonb check(jsonb_typeof(attributes)='object'), minimum_role text not null check(minimum_role in ('owner','admin','staff','public')), source_message_id uuid, approved_by uuid not null, approved_at timestamptz not null, created_at timestamptz not null default now(),
 primary key(client_id,entry_id,revision_no), foreign key(client_id,entry_id) references ai_knowledge.knowledge_entries(client_id,id), foreign key(client_id,source_message_id) references ai_knowledge.conversation_messages(client_id,id)
);
alter table ai_knowledge.knowledge_entries add constraint knowledge_revision_fk foreign key(client_id,id,current_revision_no) references ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no);
create table ai_knowledge.knowledge_relations (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'), from_entry_id uuid not null, to_entry_id uuid not null, relation_type text not null check(length(btrim(relation_type)) between 1 and 120),
 current_revision_no integer check(current_revision_no>0), status text not null default 'draft' check(status in ('draft','active','archived')), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(client_id,id), unique(client_id,from_entry_id,to_entry_id,relation_type), foreign key(client_id,from_entry_id) references ai_knowledge.knowledge_entries(client_id,id), foreign key(client_id,to_entry_id) references ai_knowledge.knowledge_entries(client_id,id), check(from_entry_id<>to_entry_id), check(status<>'active' or current_revision_no is not null)
);
create table ai_knowledge.relation_revisions (
 client_id text not null check(client_id='__CLIENT_ID__'), relation_id uuid not null, revision_no integer not null check(revision_no>0), minimum_role text not null check(minimum_role in ('owner','admin','staff','public')),
 metadata jsonb not null default '{}'::jsonb check(jsonb_typeof(metadata)='object'), approved_by uuid not null, approved_at timestamptz not null, primary key(client_id,relation_id,revision_no), foreign key(client_id,relation_id) references ai_knowledge.knowledge_relations(client_id,id)
);
alter table ai_knowledge.knowledge_relations add constraint relations_revision_fk foreign key(client_id,id,current_revision_no) references ai_knowledge.relation_revisions(client_id,relation_id,revision_no);
create table ai_knowledge.change_requests (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'), conversation_id uuid, source_message_id uuid, proposed_by uuid not null,
 status text not null default 'draft' check(status in ('draft','pending','approved','rejected','conflict','cancelled')), created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version bigint not null default 1 check(version>0),
 unique(client_id,id), foreign key(client_id,conversation_id) references ai_knowledge.conversations(client_id,id), foreign key(client_id,conversation_id,source_message_id) references ai_knowledge.conversation_messages(client_id,conversation_id,id), check(source_message_id is null or conversation_id is not null)
);
create table ai_knowledge.change_items (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'), change_request_id uuid not null, target_type text not null check(target_type in ('category','attribute','entry','relation')), target_id uuid,
 operation text not null check(operation in ('create','update','archive','restore')), base_revision_no integer check(base_revision_no>0), before_snapshot jsonb check(jsonb_typeof(before_snapshot)='object'), proposed_snapshot jsonb not null check(jsonb_typeof(proposed_snapshot)='object'),
 proposed_minimum_role text not null check(proposed_minimum_role in ('owner','admin','staff','public')), required_approval_role text not null check(required_approval_role in ('owner','admin')),
 status text not null default 'draft' check(status in ('draft','pending','approved','rejected','conflict','cancelled')), idempotency_key uuid not null, created_at timestamptz not null default now(),
 unique(client_id,id), unique(client_id,idempotency_key), foreign key(client_id,change_request_id) references ai_knowledge.change_requests(client_id,id), check(operation='create' or (target_id is not null and base_revision_no is not null))
);
create table ai_knowledge.approval_events (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'), change_item_id uuid not null, actor_user_id uuid not null,
 decision text not null check(decision in ('approve','reject','conflict')), effective_role text not null check(effective_role in ('platform_admin','owner','admin')), reason text, result_revision_no integer check(result_revision_no>0), idempotency_key uuid not null, created_at timestamptz not null default now(),
 unique(client_id,id), unique(client_id,idempotency_key), foreign key(client_id,change_item_id) references ai_knowledge.change_items(client_id,id)
);
create table ai_knowledge.audit_events (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'), actor_user_id uuid, action text not null check(action ~ '^[a-z][a-z0-9_.-]{0,79}$'),
 target_type text not null, target_id text not null, correlation_id uuid not null, result text not null check(result in ('success','denied','failed')), metadata jsonb not null default '{}'::jsonb check(jsonb_typeof(metadata)='object'), created_at timestamptz not null default now(), unique(client_id,id)
);
create index knowledge_conversation_actor_idx on ai_knowledge.conversations(client_id,actor_user_id,updated_at desc);
create index knowledge_messages_billing_idx on ai_knowledge.conversation_messages(billing_request_id) where billing_request_id is not null;
create index knowledge_categories_parent_idx on ai_knowledge.categories(client_id,parent_id,status);
create index knowledge_entries_category_idx on ai_knowledge.knowledge_entries(client_id,category_id,status);
create index knowledge_relations_to_idx on ai_knowledge.knowledge_relations(client_id,to_entry_id,status);
create index knowledge_requests_status_idx on ai_knowledge.change_requests(client_id,status,created_at desc);
create index knowledge_items_request_idx on ai_knowledge.change_items(client_id,change_request_id,status);
create index knowledge_items_status_idx on ai_knowledge.change_items(client_id,status,created_at desc);
create index knowledge_approval_item_idx on ai_knowledge.approval_events(client_id,change_item_id,created_at desc);
create index knowledge_audit_target_idx on ai_knowledge.audit_events(client_id,target_id,created_at desc);
