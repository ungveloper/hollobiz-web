import "server-only";

import type { createAdminSupabaseClient } from "@/app/_lib/admin-supabase-auth";
import {
  DEFAULT_ADMIN_ASSISTANT_PREFERENCES,
  parseAdminAssistantPreferences,
} from "@/app/_lib/admin-assistant-preferences";

type AdminSupabaseClient = NonNullable<Awaited<ReturnType<typeof createAdminSupabaseClient>>>;

// Called only after getAdminSession succeeds. Never cache across requests/users.
export async function readAdminAssistantPreferences(client: AdminSupabaseClient, userId: string) {
  const { data, error } = await client
    .from("admin_assistant_preferences")
    .select("client_id,minimum_role")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    console.error("Failed to read admin assistant preferences:", error.code);
    return { preferences: DEFAULT_ADMIN_ASSISTANT_PREFERENCES, available: false };
  }
  if (!data) return { preferences: DEFAULT_ADMIN_ASSISTANT_PREFERENCES, available: true };

  const preferences = parseAdminAssistantPreferences({
    clientId: data.client_id,
    minimumRole: data.minimum_role,
  }, true);
  return { preferences: preferences ?? DEFAULT_ADMIN_ASSISTANT_PREFERENCES, available: preferences !== null };
}
