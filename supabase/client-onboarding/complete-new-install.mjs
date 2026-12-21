import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
export const newInspectorSuffix = '_install_inspect'; // <=63 bytes even for 46-byte client IDs.
export function validateNewId(id) {
  if (typeof id !== 'string' || !/^[a-z][a-z0-9_]{0,45}$/.test(id) || id !== id.trim() || id.startsWith('pg_') || ['hollobiz','cheongmaek'].includes(id)) throw Error('Invalid or existing customer ID');
  return id;
}
function once(s, old, next) {
  if (s.split(old).length !== 2) throw Error('Installation template changed; review required');
  return s.replace(old,next);
}
function body(s) {
  const start = 'set local search_path=pg_catalog,pg_temp;\n';
  if(s.split(start).length!==2 || s.split('\ncommit;\n').length!==2) throw Error('Unexpected SQL wrapper');
  return s.split(start)[1].split('\ncommit;\n')[0]+'\n';
}
export function completeNewInstall(base,id,knowledgeHash) {
  validateNewId(id);
  if(!/^[a-f0-9]{64}$/.test(knowledgeHash)) throw Error('Invalid knowledge checksum');
  let budget=body(read('./billing-v2/02-budget-management.sql'));
  budget=once(budget,"if c not in ('hollobiz','cheongmaek') or not exists",'if not exists');
  budget=once(budget,'rolname=w and rolcanlogin and not','rolname=w and not rolcanlogin and not');
  budget=once(budget," execute format('alter role %I login password %L',m,'__SCRAM_VERIFIER__');\n",'');
  budget=once(budget,"ai_billing.set_monthly_budget('foreign',m", "ai_billing.set_monthly_budget(c||'_other',m");
  let inspect=body(read('./knowledge-v1/02-inspect-installation.sql'));
  inspect=once(inspect,"if c not in ('hollobiz','cheongmaek') or not exists",'if not exists');
  if(!inspect.includes(knowledgeHash))throw Error('Inspector checksum mismatch');
  inspect=inspect.replaceAll('_install_inspector',newInspectorSuffix);
  const readBoundary=body(read('./knowledge-v1/03-read-boundary.sql'));
  const conversationStorage=body(read('./knowledge-v1/05-conversation-storage.sql'));
  const learningCatalog=body(read('./knowledge-v1/07-learning-catalog.sql'));
  const learningDrafts=body(read('./knowledge-v1/08-learning-drafts.sql'));
  const learningAccess=body(read('./knowledge-v1/09-learning-access-proposals.sql'));
  const learningComparison=body(read('./knowledge-v1/10-learning-comparison.sql'));
  const learningIdentity=body(read('./knowledge-v1/11-learning-identity.sql'));
  const learningSearch=body(read('./knowledge-v1/12-learning-search.sql'));
  const learningPendingGuard=body(read('./knowledge-v1/13-learning-pending-guard.sql'));
  const learningScope=body(read('./knowledge-v1/14-learning-scope.sql'));
  const learningReview=body(read('./knowledge-v1/15-learning-review.sql'));
  const learningContext=body(read('./knowledge-v1/16-learning-context.sql'));
  const answerCandidates=body(read('./knowledge-v1/17-answer-candidates.sql'));
  const pagedLearningWriter=body(read('./knowledge-v1/18-paged-learning-writer.sql'));
  const overflowReviewStorage=body(read('./knowledge-v1/19-overflow-review-storage.sql'));
  const reviewQueue=body(read('./knowledge-v1/20-review-queue.sql'));
  const reviewDetail=body(read('./knowledge-v1/21-review-detail.sql'));
  const reviewCurrent=body(read('./knowledge-v1/22-review-current.sql'));
  const reviewDecision=body(read('./knowledge-v1/23-review-decision.sql'));
  const reviewApproval=body(read('./knowledge-v1/24-review-approval.sql'));
  const reviewApprovalEdit=body(read('./knowledge-v1/25-review-approval-edit.sql'));
  const reviewHistory=body(read('./knowledge-v1/26-review-history.sql'));
  const knowledgeRestore=body(read('./knowledge-v1/27-knowledge-restore.sql'));
  const workRequests=body(read('./knowledge-v1/28-work-requests.sql'));
  const roles=['_billing_writer','_billing_executor','_budget_manager','_budget_executor',newInspectorSuffix].map(x=>`'${id}${x}'`).join(',');
  const final=`do $$\nbegin
 if (select count(*) from pg_roles where rolname in (${roles}) and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))<>5
 or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname in (${roles}))
 or exists(select 1 from ai_billing.requests) or exists(select 1 from ai_billing.monthly_budgets) or exists(select 1 from ai_billing.budget_change_events)
 or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb
 then raise exception 'STOP: fresh installation postcondition'; end if;
end; $$;\ncommit;\nselect '${id}' as client_id,'STEP 04-02B-2B NEW INSTALL SQL PASS' as result,3 as billing_tables,15 as knowledge_tables,0 as request_count,'NOLOGIN' as writer_state,'NOLOGIN' as manager_state;\n`;
  if(base.split('\ncommit;\n').length!==2)throw Error('Unexpected base SQL wrapper');
  const sql=base.split('\ncommit;\n')[0]+'\n'+(budget+inspect+readBoundary+conversationStorage+learningCatalog+learningDrafts+learningAccess+learningComparison+learningIdentity+learningSearch+learningPendingGuard+learningScope+learningReview+learningContext+answerCandidates+pagedLearningWriter+overflowReviewStorage+reviewQueue+reviewDetail+reviewCurrent+reviewDecision+reviewApproval+reviewApprovalEdit+reviewHistory+knowledgeRestore+workRequests).replaceAll('__CLIENT_ID__',id)+final;
  if(/__CLIENT_ID__|__SCRAM_VERIFIER__|__KNOWLEDGE_HASH__/.test(sql)||/^commit;/gm.test(sql.slice(0,sql.lastIndexOf('\ncommit;\n'))))throw Error('Unexpected SQL placeholder or transaction');
  return sql.replace('-- HOLLOBIZ STEP 04-02A | NEW |','-- HOLLOBIZ STEP 04-02B-2B | NEW |');
}
