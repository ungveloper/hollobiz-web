import { approveAdminReview } from "@/app/_lib/admin-review-decision";
import { handleReviewWrite } from "@/app/_lib/admin-review-request";
import { parseReviewApprovalRequest } from "@/app/_lib/review-queue-contract";

// STEP 06D-2: same-origin POST by platform root only. Actor comes from the session, never the body.
// STEP 06D-3: items may carry edits (50 x 500 characters); the parser also caps the items at 96 KiB.
export async function POST(request:Request) {
  return handleReviewWrite(request,131072,"REVIEW_APPROVAL_UNAVAILABLE",parseReviewApprovalRequest,approveAdminReview);
}
