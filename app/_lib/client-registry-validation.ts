export const existingClientIds = ["hollobiz", "cheongmaek"] as const;
export function validNewClientId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9_]{0,45}$/.test(value) && value === value.trim() && !value.startsWith("pg_") && !(existingClientIds as readonly string[]).includes(value);
}
export function validClientName(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim() && [...value].length <= 120 && !/[\p{Cc}\p{Cs}]/u.test(value);
}
export type RegistryAction = { action: "list" } | { action: "create"; clientId: string; displayName: string } | { action: "install"; clientId: string };
export function parseRegistryAction(value: unknown): RegistryAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const b = value as Record<string, unknown>;
  const exact = (...keys: string[]) => Object.keys(b).length === keys.length && keys.every(k => Object.hasOwn(b, k));
  if (b.action === "list" && exact("action")) return { action: "list" };
  if (b.action === "create" && exact("action", "clientId", "displayName") && validNewClientId(b.clientId) && validClientName(b.displayName)) return { action: "create", clientId: b.clientId, displayName: b.displayName };
  if (b.action === "install" && exact("action", "clientId") && validNewClientId(b.clientId)) return { action: "install", clientId: b.clientId };
  return null;
}
