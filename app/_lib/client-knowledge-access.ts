import "server-only";
import { getClientAccess } from "@/app/_lib/client-supabase-auth";
import type { ClientMembership } from "@/app/_lib/client-auth-access";

// This is an authorization lookup, not a durable capability. Repeat at the read
// boundary; do not accept a role from a browser, cache the result, or use root
// admin cookies. The dedicated knowledge DB reader remains NOLOGIN until wired.
export async function getClientKnowledgeRole(clientId: unknown): Promise<ClientMembership["role"] | null> {
  if (typeof clientId !== "string" || !/^[a-z][a-z0-9_]{0,45}$/.test(clientId) || clientId.startsWith("pg_")) return null;
  try {
    const access = await getClientAccess();
    return access?.memberships.find(m => m.clientId === clientId)?.role ?? null;
  } catch {
    return null;
  }
}
