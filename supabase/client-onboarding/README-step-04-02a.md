# STEP 04-02A — registry / knowledge schema and generated onboarding SQL

Baseline: `bb7a790b5fdf8c924b9d7e8ed96f105cee730cef`. Existing billing migrations 01–11 are historical; never rerun them in an installed project. This change adds templates and a local generator only; no application route, credential resolver, authentication or UI is changed.

## Use

From the repository root:

```sh
node --test supabase/client-onboarding/generate-install.test.mjs
node supabase/client-onboarding/generate-install.mjs existing hollobiz > hollobiz-install.sql
node supabase/client-onboarding/generate-install.mjs existing cheongmaek > cheongmaek-install.sql
```

Prefer generating files outside the repository to avoid committing rendered SQL or customer names. Stop every app instance and any concurrent administrative writes before installation. Run each complete generated transaction in the corresponding Supabase SQL Editor. Do not run a fragment, select only part of a generated SQL batch, run a second time after success, or run a `new` installation in an existing project. An error is a stop condition; inspect the actual database state before resuming. Installation in the two physical databases is not one distributed transaction. A success in one is not rolled back automatically if the other fails.

- `existing hollobiz`: central `platform` 10 tables and `ai_knowledge` 15 tables. Both existing client IDs are seeded as provisioning. Hollobiz knowledge marked applied only, Cheongmaek prepared only; neither verified. No admin, membership, connection, secret or knowledge row is seeded (except tenant_identity). Existing billing baseline 4/2 pending/542000 nanoUSD; no budget rows.
- `existing cheongmaek`: `ai_knowledge` 15 tables; no central registry. Billing baseline 4/0 pending/4140000 nanoUSD; no budget rows. Central installation state remains prepared until later explicit server-side verification.
- Both modes guard the prior 03F-2 billing roles and function owners and preserve existing rows. A new message-to-billing FK adds reference enforcement to the existing billing table without rewriting existing records; its tenant trigger is invoker and has no exposed runtime role. Existing Auth objects are untouched. New schemas have RLS enabled and zero policies and no privileges for existing API or billing roles. No application has access yet. They must not be added to the Supabase exposed schema list.

## Future new clients (generation only in 04-02A)

```sh
node supabase/client-onboarding/generate-install.mjs register sample_client '신규 고객사' > /tmp/sample-central.sql
node supabase/client-onboarding/generate-install.mjs new sample_client > /tmp/sample-install.sql
```

Registration is a trusted SQL Editor operation in central DB; creates draft and prepared records plus an audit event, not activation. The second SQL installs the final hardened billing schema and knowledge schema into a fresh separate Supabase project. No login password is generated and the billing writer is NOLOGIN until a secure credential preparation step. Never use either sample command against existing clients. The new project installer includes rollback-only synthetic reservation/settlement checks copied from the verified 03F-2 function policy; it must be verified in a real fresh project before production use. Its output is not proof of TLS connection, actual writer authentication, actual provider usage or active registration. Fixed ID guard, private RLS, template SHA-256 and existing cost preservation are not a complete security certification.

`client_id` restricted to 1–46 ASCII lowercase letters/digits/underscore, begins with a letter, excludes pg_ prefix and existing IDs for new/register. 46 is required to avoid truncating the 17-byte `_billing_executor` suffix past PostgreSQL's 63-byte identifier limit. Template hash is a version fingerprint, not a proof of deployed schema; actual catalog checks and tenant identity must be used later. No secret values in registry or generated SQL.

## Deferred to 04-02B / 04-03 / 04-04 / 04-05 / 05–06

Registration UI, central role and credential resolver, actual connection metadata, activation checks, real new project installation/LOGIN verification, membership/authorization, current data read/write functions, approved revision immutability and visibility inheritance, indirect category-cycle validation under transaction locking, type/JSON validation, approval idempotency and audit metadata allowlists. All new tables are locked out of existing app roles until those features are implemented. The existing 2-client runtime is unchanged and is not yet gated by the new registry. Do not use these private tables for real data before authorization is implemented. No real OpenAI call needed here.
