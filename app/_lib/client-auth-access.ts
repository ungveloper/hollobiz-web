export type ClientMembership = { clientId: string; displayName: string; role: "owner" | "admin" | "staff" | "public" };
export function parseClientAccess(value: unknown): ClientMembership[] | null {
  if (!value || typeof value !== "object" || !("ok" in value) || value.ok !== true || !("memberships" in value) || !Array.isArray(value.memberships) || !value.memberships.length) return null;
  const seen = new Set<string>();
  const result: ClientMembership[] = [];
  for (const m of value.memberships) {
    if (!m || typeof m !== "object" || typeof m.clientId !== "string" || !/^[a-z][a-z0-9_]{0,45}$/.test(m.clientId) || seen.has(m.clientId) || typeof m.displayName !== "string" || !m.displayName.trim() || m.displayName.length > 120 || (m.role !== "owner" && m.role !== "admin" && m.role !== "staff" && m.role !== "public")) return null;
    seen.add(m.clientId);
    result.push({ clientId: m.clientId, displayName: m.displayName, role: m.role });
  }
  return result;
}
