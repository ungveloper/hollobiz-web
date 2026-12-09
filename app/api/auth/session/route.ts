import { getAdminSession } from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";
import { connection, NextResponse } from "next/server";

export async function GET() {
  await connection();
  const headers = { "Cache-Control": "private, no-store" };
  if (!getSupabaseAuthConfig()) {
    return NextResponse.json({ error: "AUTH_NOT_CONFIGURED" }, { status: 503, headers });
  }

  const session = await getAdminSession();
  return NextResponse.json(session ? { authenticated: true } : null, { headers });
}
