import { approveAdminReview } from "@/app/_lib/admin-review-decision";
import { handleReviewWrite } from "@/app/_lib/admin-review-request";
import { parseReviewApprovalRequest } from "@/app/_lib/review-queue-contract";

// STEP 06D-2: same-origin POST by platform root only. Actor comes from the session, never the body.
// 50 items of {itemId, minimumRole} fit well inside 8 KiB.
export async function POST(request:Request) {
  return handleReviewWrite(request,8192,"REVIEW_APPROVAL_UNAVAILABLE",parseReviewApprovalRequest,approveAdminReview);
}
