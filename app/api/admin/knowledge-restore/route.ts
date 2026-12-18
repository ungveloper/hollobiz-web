import { restoreAdminKnowledgeRevision } from "@/app/_lib/admin-knowledge-restore";
import { handleReviewWrite } from "@/app/_lib/admin-review-request";
import { parseKnowledgeRestoreRequest } from "@/app/_lib/review-queue-contract";

// STEP 06E-2: same-origin POST by platform root only. Actor comes from the session, never the body.
export async function POST(request:Request) {
  return handleReviewWrite(request,4096,"KNOWLEDGE_RESTORE_UNAVAILABLE",parseKnowledgeRestoreRequest,restoreAdminKnowledgeRevision);
}
