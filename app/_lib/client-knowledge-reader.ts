import "server-only";
import { assertPagedLearningNotAborted, collectPagedLearningSnapshot, PagedLearningOverflow } from "@/app/_lib/paged-learning-comparison";
import { makeAnswerCandidateContext } from "@/app/_lib/answer-candidate-context";
import { X509Certificate } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { checkServerIdentity, type PeerCertificate } from "node:tls";
import postgres from "postgres";
import { parseLearningCatalog } from "@/app/_lib/learning-structure";
import { makeComparisonSnapshot, MAX_COMPARISON_ENTRIES } from "@/app/_lib/learning-comparison";
import type { ClientMembership } from "@/app/_lib/client-auth-access";
import { bindSearchToSnapshot, LEARNING_SEARCH_LIMIT, parseLearningSearchResult, searchQueryEligible, type LearningSearchResult } from "@/app/_lib/learning-search-context";

export const validKnowledgeClientId = (v: unknown): v is string => typeof v === "string" && /^[a-z][a-z0-9_]{0,45}$/.test(v) && v === v.trim() && !v.startsWith("pg_");
export const validKnowledgeCursor = (v: unknown): v is string => typeof v === "string" && v.length === 36 && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
export const validKnowledgeLimit = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 50;
const validRole = (v: unknown): v is ClientMembership["role"] => v === "owner" || v === "admin" || v === "staff" || v === "public";
const ref = (v: string | undefined) => /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(v ?? "")?.[1];
const secret = /^[a-f0-9]{64}$/;

// The existing writer URI supplies only the verified network endpoint and CA.
// Never use its password for knowledge reads. No generic or cross-client fallback.
export function resolveTenantKnowledgeCredential(id: unknown, kind: "KNOWLEDGE" | "CONVERSATION", env: NodeJS.ProcessEnv = process.env) {
  if (!validKnowledgeClientId(id)) return null;
  try {
    const suffix = id.toUpperCase(), key = `SUPABASE_${kind}_PASSWORD_${suffix}`;
    const project = ref(env[`SUPABASE_URL_${suffix}`]), root = ref(env.SUPABASE_URL_HOLLOBIZ), other = ref(env.SUPABASE_URL_CHEONGMAEK);
    const password = env[key];
    if (!project || !root || !other || root === other || ref(env.NEXT_PUBLIC_SUPABASE_URL) !== root || !password || !secret.test(password)) return null;
    const u = new URL(env[`SUPABASE_DB_URL_${suffix}`] ?? ""), certPath = u.searchParams.get("sslrootcert");
    if (u.protocol !== "postgresql:" || !/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(u.hostname) || u.port !== "5432" || u.pathname !== "/postgres" || u.hash ||
        u.username !== `${id}_billing_writer.${project}` || !secret.test(decodeURIComponent(u.password)) ||
        [...u.searchParams.keys()].length !== 2 || u.searchParams.getAll("sslmode").length !== 1 || u.searchParams.get("sslmode") !== "verify-full" ||
        !certPath || !isAbsolute(certPath) || /[\r\n\0]/.test(certPath) || !lstatSync(certPath).isFile()) return null;
    for (const [name, value] of Object.entries(env)) {
      if (!value || name === key) continue;
      if (name.startsWith("SUPABASE_URL_") && name !== `SUPABASE_URL_${suffix}` && ref(value) === project) return null;
      if (name.startsWith("SUPABASE_DB_URL_") && decodeURIComponent(new URL(value).password) === password) return null;
      if ((name.startsWith("SUPABASE_BUDGET_PASSWORD_") || name.startsWith("SUPABASE_KNOWLEDGE_PASSWORD_") || name.startsWith("SUPABASE_CONVERSATION_PASSWORD_") || name === "SUPABASE_INSTALL_SYNC_PASSWORD") && value === password) return null;
      if (name.startsWith("NEXT_PUBLIC_") && value.includes(password)) return null;
    }
    const ca = readFileSync(certPath, "utf8"), cert = new X509Certificate(ca);
    if (!cert.ca || Date.parse(cert.validFrom) > Date.now() || Date.parse(cert.validTo) <= Date.now()) return null;
    return {id, project, host:u.hostname, ca, password};
  } catch { return null; }
}
export function resolveKnowledgeReader(id: unknown, env: NodeJS.ProcessEnv = process.env) {
  return resolveTenantKnowledgeCredential(id, "KNOWLEDGE", env);
}
export type KnowledgeReader = NonNullable<ReturnType<typeof resolveKnowledgeReader>>;
export type ApprovedKnowledge = {entryId:string;revisionNo:number;title:string;content:string};
export function parseApprovedKnowledge(rows: unknown, after: string | null, limit: number): ApprovedKnowledge[] {
  if (!Array.isArray(rows) || rows.length > limit) throw Error("KNOWLEDGE_INVALID_RESULT");
  let previous = after, bytes = 0;
  return rows.map(row => {
    if (!row || !validKnowledgeCursor(row.entry_id) || (previous !== null && row.entry_id <= previous) || !Number.isSafeInteger(row.revision_no) || row.revision_no < 1 ||
        typeof row.title !== "string" || !row.title.trim() || [...row.title].length > 300 || typeof row.content !== "string") throw Error("KNOWLEDGE_INVALID_RESULT");
    const size = Buffer.byteLength(row.content,"utf8");
    bytes += size + Buffer.byteLength(row.title,"utf8");
    if (size > 65536 || bytes > 524288) throw Error("KNOWLEDGE_RESULT_TOO_LARGE");
    previous = row.entry_id;
    return {entryId:row.entry_id,revisionNo:row.revision_no,title:row.title,content:row.content};
  });
}

// Internal only: the caller must hold the central runtime lock and derive role from live authorization.
async function withKnowledgeReader<T>(config:KnowledgeReader,work:(sql:Awaited<ReturnType<ReturnType<typeof postgres>["reserve"]>>)=>Promise<T>,consistent=false) {
  const host=config.host, expectedRole=`${config.id}_knowledge_read`;
  const db=postgres({host,port:5432,database:"postgres",username:`${expectedRole}.${config.project}`,password:config.password,
    ssl:{ca:config.ca,rejectUnauthorized:true,servername:host,checkServerIdentity:(_name:string,peer:PeerCertificate)=>checkServerIdentity(host,peer)},
    max:1,connect_timeout:10,idle_timeout:5,prepare:false,fetch_types:false,onnotice:()=>undefined});
  const deadline=setTimeout(()=>{void db.end({timeout:0}).catch(()=>undefined)},15000);
  try {
    const sql=await db.reserve();
    try {
      if(consistent)await sql`begin isolation level repeatable read read only`;
      else await sql`begin read only`;
      try {
        await sql`set local statement_timeout='8s'`;
        const [check]=await sql<{allowed:boolean}[]>`select current_user=${expectedRole} and session_user=current_user
          and exists(select 1 from pg_roles where rolname=current_user and rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
          and not exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=current_user)
          and not exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(current_user,n.oid,'USAGE,CREATE'))
          and not has_schema_privilege(current_user,'ai_knowledge','CREATE')
          and not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='ai_knowledge' and c.relkind='r' and (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) as allowed`;
        if(check?.allowed!==true)throw Error("KNOWLEDGE_ROLE_INVALID");
        const [identity]=await sql<{client_id:string|null}[]>`select ai_knowledge.reader_identity_v1() as client_id`;
        if(identity?.client_id!==config.id)throw Error("KNOWLEDGE_IDENTITY_INVALID");
        const result=await work(sql);
        await sql`commit`;
        return result;
      } catch(error) { await sql`rollback`.catch(()=>undefined); throw error; }
    } finally { await sql.release(); }
  } finally { clearTimeout(deadline); await db.end({timeout:0}).catch(()=>undefined); }
}

export async function readApprovedKnowledge(config:KnowledgeReader, role:ClientMembership["role"], after:string|null, limit:number) {
  if (!validRole(role) || (after !== null && !validKnowledgeCursor(after)) || !validKnowledgeLimit(limit)) throw Error("KNOWLEDGE_INVALID_INPUT");
  return withKnowledgeReader(config,async sql=>{
    const rows=await sql`select entry_id,revision_no,title,case when octet_length(content)<=65536 then content else null end as content from ai_knowledge.read_approved_entries_v1(${config.id},${role},${after}::uuid,${limit}) order by entry_id`;
    return parseApprovedKnowledge(rows,after,limit);
  });
}

// Server-internal only. No route or browser permission is added by this step.
export async function readLearningCatalog(config:KnowledgeReader,role:ClientMembership["role"]) {
  if(!validRole(role))throw Error("KNOWLEDGE_INVALID_INPUT");
  return withKnowledgeReader(config,async sql=>{
    const [check]=await sql<{allowed:boolean}[]>`select exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.read_learning_catalog_v1(text,text)') and p.prosecdef and r.rolname=${config.id+"_knowledge_exec"} and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls) and has_function_privilege(current_user,p.oid,'EXECUTE') and not exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role','supabase_auth_admin') and has_function_privilege(a.oid,p.oid,'EXECUTE'))) as allowed`;
    if(check?.allowed!==true)throw Error("LEARNING_CATALOG_ROLE_INVALID");
    const rows=await sql<{catalog:unknown}[]>`select ai_knowledge.read_learning_catalog_v1(${config.id},${role}) as catalog`;
    if(rows.length!==1)throw Error("LEARNING_CATALOG_INVALID");
    return parseLearningCatalog(rows[0].catalog);
  });
}

// Internal comparison foundation only. Future caller must hold the central runtime lock,
// revalidate platform-root identity and bind this reader to the selected tenant runtime.
// No browser-selected role, no fallback, no paging across inconsistent snapshots.
export async function readLearningComparisonSnapshot(config:KnowledgeReader) {
  return withKnowledgeReader(config,async sql=>{
    const [check]=await sql<{allowed:boolean}[]>`select exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)') and p.prosecdef and r.rolname=${config.id+"_knowledge_exec"} and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls) and has_function_privilege(current_user,p.oid,'EXECUTE') and not exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role','supabase_auth_admin') and has_function_privilege(a.oid,p.oid,'EXECUTE'))) as allowed`;
    if(check?.allowed!==true)throw Error("LEARNING_COMPARISON_ROLE_INVALID");
    // One query and one lookahead row; 50 means the comparison limit was exceeded.
    const rows=await sql`select entry_id,revision_no,title,case when octet_length(content)<=65536 then content else null end as content from ai_knowledge.read_approved_entries_v1(${config.id},${"owner"},${null}::uuid,${MAX_COMPARISON_ENTRIES+1}) order by entry_id`;
    return makeComparisonSnapshot(parseApprovedKnowledge(rows,null,MAX_COMPARISON_ENTRIES+1));
  });
}

// Root-only entry point retains the original owner scope and signature.
export async function readLearningComparisonContext(config:KnowledgeReader,input:string) {
  return readRoleScopedLearningContext(config,"owner",input);
}

// Trusted server caller only. Both RPCs use the SAME live-authorized role.
// No default, browser authority, or fallback to owner. Keep a complete bounded snapshot.
export async function readRoleScopedLearningContext(config:KnowledgeReader,role:ClientMembership["role"],input:string) {
  if(!validRole(role)||!validKnowledgeClientId(config.id))throw Error("KNOWLEDGE_INVALID_INPUT");
  return withKnowledgeReader(config,async sql=>{
    const [check]=await sql<{allowed:boolean}[]>`select count(*)=2
      and coalesce(bool_and(p.prosecdef and p.provolatile='s' and r.rolname=${config.id+"_knowledge_exec"}
      and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls)
      and has_function_privilege(current_user,p.oid,'EXECUTE')
      and not exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role','supabase_auth_admin') and has_function_privilege(a.oid,p.oid,'EXECUTE'))
      and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE')),false) as allowed
      from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid in (to_regprocedure('ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)'),to_regprocedure('ai_knowledge.search_learning_candidates_v1(text,text,text,integer)'))`;
    if(check?.allowed!==true)throw Error("LEARNING_SEARCH_ROLE_INVALID");
    // Preserve v3 bounds and UUID ordering. Never replace this read with a candidate subset.
    const rows=await sql`select entry_id,revision_no,title,case when octet_length(content)<=65536 then content else null end as content from ai_knowledge.read_approved_entries_v1(${config.id},${role},${null}::uuid,${MAX_COMPARISON_ENTRIES+1}) order by entry_id`;
    const snapshot=makeComparisonSnapshot(parseApprovedKnowledge(rows,null,MAX_COMPARISON_ENTRIES+1));
    let search:LearningSearchResult={status:"not_queried",coverage:"candidate_only"};
    // Never cut off a long message or misrepresent it as a no-match query.
    if(searchQueryEligible(input)){
      const result=await sql<{result:unknown}[]>`select ai_knowledge.search_learning_candidates_v1(${config.id},${role},${input},${LEARNING_SEARCH_LIMIT}) as result`;
      if(result.length!==1)throw Error("LEARNING_SEARCH_INVALID_RESULT");
      search=parseLearningSearchResult(result[0].result,LEARNING_SEARCH_LIMIT);
    }
    return {snapshot,search:bindSearchToSnapshot(search,snapshot.entries)};
  },true);
}

// STEP 05F-3A: internal foundation only; NOT used for learning comparison or
// answer admission yet. Caller must hold runtime lock and derive role from live
// authorization. Search IDs and their current contents share ONE read snapshot.
export async function readAnswerCandidateContext(config:KnowledgeReader,role:ClientMembership["role"],input:string) {
  if(!validRole(role)||!validKnowledgeClientId(config.id)||typeof input!=="string")throw Error("KNOWLEDGE_INVALID_INPUT");
  return withKnowledgeReader(config,async sql=>{
    const [check]=await sql<{allowed:boolean}[]>`select count(*)=2
      and coalesce(bool_and(p.prosecdef and p.provolatile='s' and r.rolname=${config.id+"_knowledge_exec"}
      and 'row_security=on'=any(p.proconfig)
      and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls)
      and has_function_privilege(current_user,p.oid,'EXECUTE')
      and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.privilege_type='EXECUTE' and a.grantee not in (p.proowner,(select oid from pg_roles where rolname=current_user)))
      and not exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role','supabase_auth_admin') and has_function_privilege(a.oid,p.oid,'EXECUTE'))),false) as allowed
      from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid in (to_regprocedure('ai_knowledge.read_answer_candidates_v1(text,text,uuid[])'),to_regprocedure('ai_knowledge.search_learning_candidates_v1(text,text,text,integer)'))`;
    if(check?.allowed!==true)throw Error("ANSWER_CANDIDATE_ROLE_INVALID");
    if(!searchQueryEligible(input))return makeAnswerCandidateContext({status:"not_queried",coverage:"candidate_only"},[]);
    const result=await sql<{result:unknown}[]>`select ai_knowledge.search_learning_candidates_v1(${config.id},${role},${input},${LEARNING_SEARCH_LIMIT}) as result`;
    if(result.length!==1)throw Error("LEARNING_SEARCH_INVALID_RESULT");
    const search=parseLearningSearchResult(result[0].result,LEARNING_SEARCH_LIMIT);
    if(search.status!=="ok")return makeAnswerCandidateContext(search,[]);
    const ids=search.candidates.map(c=>c.entryId);
    // Explicit text -> jsonb to avoid postgres.js JSON string double serialization.
    // SQL validates the bounded ID array; server verifies EVERY returned ID/revision.
    const rows=await sql`select entry_id,revision_no,title,content from ai_knowledge.read_answer_candidates_v1(${config.id},${role},array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)::uuid)) order by entry_id`;
    return makeAnswerCandidateContext(search,parseApprovedKnowledge(rows,null,LEARNING_SEARCH_LIMIT));
  },true);
}

// STEP 05F-3C-1: server-internal root-only comparison foundation. Not a writer
// input, answer envelope, or authorization token. The caller must verify live
// platform root and hold the central runtime lock; no browser role argument.
// All pages, approved catalog and lexical hint share one read-only snapshot.
export async function readPagedLearningComparisonContext(config:KnowledgeReader,input:string,signal:AbortSignal) {
  if(!validKnowledgeClientId(config.id)||typeof input!=="string"||!input.trim()||input.length>4000||input.includes("\0")||/\p{Cs}/u.test(input))throw Error("KNOWLEDGE_INVALID_INPUT");
  assertPagedLearningNotAborted(signal);
  const result=await withKnowledgeReader(config,async sql=>{
    const [check]=await sql<{allowed:boolean}[]>`select count(*)=3
      and coalesce(bool_and(p.prosecdef and p.provolatile='s' and r.rolname=${config.id+"_knowledge_exec"}
      and 'row_security=on'=any(p.proconfig)
      and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(p.proconfig) q(x)))
      and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls)
      and has_function_privilege(current_user,p.oid,'EXECUTE')
      and not exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role','supabase_auth_admin') and has_function_privilege(a.oid,p.oid,'EXECUTE'))
      and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.privilege_type='EXECUTE' and a.grantee not in (p.proowner,(select oid from pg_roles where rolname=current_user)) and not (p.oid in (to_regprocedure('ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)'),to_regprocedure('ai_knowledge.read_learning_catalog_v1(text,text)')) and a.grantee=(select oid from pg_roles where rolname=${config.id+"_conv_exec"})))),false) as allowed
      from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid in (to_regprocedure('ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)'),to_regprocedure('ai_knowledge.read_learning_catalog_v1(text,text)'),to_regprocedure('ai_knowledge.search_learning_candidates_v1(text,text,text,integer)'))`;
    if(check?.allowed!==true)throw Error("PAGED_LEARNING_ROLE_INVALID");
    let snapshot:Awaited<ReturnType<typeof collectPagedLearningSnapshot>>;
    try {
      snapshot=await collectPagedLearningSnapshot(async(after,limit)=>{
        const rows=await sql`select entry_id,revision_no,title,case when octet_length(content)<=65536 then content else null end as content from ai_knowledge.read_approved_entries_v1(${config.id},${"owner"},${after}::uuid,${limit}) order by entry_id`;
        return parseApprovedKnowledge(rows,after,limit);
      },signal);
    }catch(error){
      // Only the local collector's validated bound may survive a successful
      // read-only COMMIT. SQL errors and uncertain completion stay failures.
      if(error instanceof PagedLearningOverflow){assertPagedLearningNotAborted(signal);return error;}
      throw error;
    }
    assertPagedLearningNotAborted(signal);
    const catalogs=await sql<{catalog:unknown}[]>`select ai_knowledge.read_learning_catalog_v1(${config.id},${"owner"}) as catalog`;
    if(catalogs.length!==1)throw Error("LEARNING_CATALOG_INVALID");
    const catalog=parseLearningCatalog(catalogs[0].catalog);
    assertPagedLearningNotAborted(signal);
    let search:LearningSearchResult={status:"not_queried",coverage:"candidate_only"};
    if(searchQueryEligible(input)){
      const rows=await sql<{result:unknown}[]>`select ai_knowledge.search_learning_candidates_v1(${config.id},${"owner"},${input},${LEARNING_SEARCH_LIMIT}) as result`;
      if(rows.length!==1)throw Error("LEARNING_SEARCH_INVALID_RESULT");
      search=parseLearningSearchResult(rows[0].result,LEARNING_SEARCH_LIMIT);
    }
    assertPagedLearningNotAborted(signal);
    return {snapshot,catalog,search:bindSearchToSnapshot(search,snapshot.approvedEntries)};
  },true);
  assertPagedLearningNotAborted(signal);
  if(result instanceof PagedLearningOverflow)throw result;
  return result;
}
