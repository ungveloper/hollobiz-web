import { readAdminKnowledgeRevisions } from "@/app/_lib/admin-knowledge-restore";
import { handleReviewWrite } from "@/app/_lib/admin-review-request";
import { parseKnowledgeRevisionsRequest } from "@/app/_lib/review-queue-contract";

// STEP 06E-2: read-only, same-origin POST by platform root only (shared JSON POST handling). No role/actor input.
export async function POST(request:Request) {
  return handleReviewWrite(request,4096,"KNOWLEDGE_REVISIONS_UNAVAILABLE",parseKnowledgeRevisionsRequest,readAdminKnowledgeRevisions);
}
