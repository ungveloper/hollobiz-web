import { handlers, isAdminAuthConfigured } from "@/app/_lib/admin-auth";
import { connection, type NextRequest } from "next/server";

function unavailable() {
  return Response.json(
    { error: { code: "AUTH_NOT_CONFIGURED", message: "로그인 설정이 필요합니다." } },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET(request: NextRequest) {
  await connection();
  if (!isAdminAuthConfigured()) return unavailable();
  return handlers.GET(request);
}

export async function POST(request: NextRequest) {
  if (!isAdminAuthConfigured()) return unavailable();
  return handlers.POST(request);
}
