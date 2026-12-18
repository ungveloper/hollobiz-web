import { readAdminReviewHistoryDetail } from "@/app/_lib/admin-review-history";
import { handleReviewWrite } from "@/app/_lib/admin-review-request";
import { parseReviewHistoryDetailRequest } from "@/app/_lib/review-queue-contract";

// STEP 06E-1: read-only, same-origin POST by platform root only (shared JSON POST handling). No role/actor input.
export async function POST(request:Request) {
  return handleReviewWrite(request,4096,"REVIEW_HISTORY_UNAVAILABLE",parseReviewHistoryDetailRequest,readAdminReviewHistoryDetail);
}
