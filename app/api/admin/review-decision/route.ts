import { decideAdminReview } from "@/app/_lib/admin-review-decision";
import { handleReviewWrite } from "@/app/_lib/admin-review-request";
import { parseReviewDecisionRequest } from "@/app/_lib/review-queue-contract";

// STEP 06D-1: same-origin POST by platform root only. Actor comes from the session, never the body.
export async function POST(request:Request) {
  return handleReviewWrite(request,4096,"REVIEW_DECISION_UNAVAILABLE",parseReviewDecisionRequest,decideAdminReview);
}
