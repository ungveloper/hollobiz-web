import { createAdminSupabaseClient, getAdminSession } from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";
import { parseAdminAssistantPreferences } from "@/app/_lib/admin-assistant-preferences";
import { NextResponse } from "next/server";

function reply(status: number, ok: boolean) {
  return NextResponse.json({ ok }, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const config = getSupabaseAuthConfig();
  if (!config) return reply(503, false);
  if (request.headers.get("origin") !== config.origin) return reply(403, false);
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return reply(415, false);
  }

  const client = await createAdminSupabaseClient(true);
  if (!client) return reply(503, false);
  const session = await getAdminSession(client);
  if (!session) return reply(401, false);

  const body: unknown = await request.json().catch(() => null);
  const preferences = parseAdminAssistantPreferences(body);
  if (!preferences) return reply(400, false);

  // Identity comes from the verified session, never from the request body.
  const { error } = await client.from("admin_assistant_preferences").upsert({
    user_id: session.user.id,
    client_id: preferences.clientId,
    minimum_role: preferences.minimumRole,
  }, { onConflict: "user_id" });
  if (error) {
    console.error("Failed to save admin assistant preferences:", error.code);
    return reply(503, false);
  }
  return reply(200, true);
}
