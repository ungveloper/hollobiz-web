export type ClientAdminRole = "owner" | "admin";
export type RegistrationStatus = "pending" | "inactive";
export type RegistrationAction =
  | { action: "list" }
  | { action: "create"; clientId: string; email: string; role: ClientAdminRole }
  | { action: "update"; id: string; role: ClientAdminRole; status: RegistrationStatus; expectedVersion: string };
export type RegistrationClient = { id: string; displayName: string; status: string };
export type AdminRegistration = { id: string; clientId: string; email: string; role: ClientAdminRole; status: RegistrationStatus; version: string; updatedAt: string };
export type RegistrationSnapshot = { rootEmail: string; clients: RegistrationClient[]; registrations: AdminRegistration[] };
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
export const validRegistrationClient = (v: unknown): v is string => typeof v === "string" && v === v.trim() && /^[a-z][a-z0-9_]{0,45}$/.test(v) && !v.startsWith("pg_");
export const validRegistrationRole = (v: unknown): v is ClientAdminRole => v === "owner" || v === "admin";
export const validRegistrationStatus = (v: unknown): v is RegistrationStatus => v === "pending" || v === "inactive";
const validUuid = (v: unknown): v is string => typeof v === "string" && v === v.trim() && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const validVersion = (v: unknown): v is string => typeof v === "string" && v === v.trim() && /^[1-9][0-9]{0,18}$/.test(v) && BigInt(v) <= BigInt("9223372036854775807");
export function validRegistrationEmail(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 254 || v !== v.trim().toLowerCase()) return false;
  const [local, domain, ...extra] = v.split("@");
  return extra.length === 0 && !!local && local.length <= 64 && /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*$/.test(local) && !!domain && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain);
}
export const canRegisterForClient = (status: string) => ["draft", "provisioning", "active"].includes(status);
export function parseRegistrationAction(v: unknown): RegistrationAction | null {
  if (!object(v)) return null;
  if (v.action === "list" && exact(v, ["action"])) return { action: "list" };
  if (v.action === "create" && exact(v, ["action", "clientId", "email", "role"]) && validRegistrationClient(v.clientId) && validRegistrationEmail(v.email) && validRegistrationRole(v.role)) return { action: "create", clientId: v.clientId, email: v.email, role: v.role };
  if (v.action === "update" && exact(v, ["action", "id", "role", "status", "expectedVersion"]) && validUuid(v.id) && validRegistrationRole(v.role) && validRegistrationStatus(v.status) && validVersion(v.expectedVersion)) return { action: "update", id: v.id, role: v.role, status: v.status, expectedVersion: v.expectedVersion };
  return null;
}
export function parseRegistrationSnapshot(v: unknown): RegistrationSnapshot | null {
  if (!object(v) || v.ok !== true || typeof v.rootEmail !== "string" || v.rootEmail.length > 254 || !Array.isArray(v.clients) || !Array.isArray(v.registrations)) return null;
  const clients: RegistrationClient[] = [], registrations: AdminRegistration[] = [];
  const clientIds = new Set<string>(), registrationIds = new Set<string>(), registrationKeys = new Set<string>();
  for (const c of v.clients) {
    if (!object(c) || !validRegistrationClient(c.id) || clientIds.has(c.id) || typeof c.displayName !== "string" || !c.displayName.trim() || typeof c.status !== "string" || !["draft","provisioning","active","suspended","failed","archived"].includes(c.status)) return null;
    clientIds.add(c.id); clients.push({ id: c.id, displayName: c.displayName, status: c.status });
  }
  for (const r of v.registrations) {
    if (!object(r) || !validUuid(r.id) || registrationIds.has(r.id) || !validRegistrationClient(r.clientId) || !clientIds.has(r.clientId) || !validRegistrationEmail(r.email) || registrationKeys.has(`${r.clientId}:${r.email}`) || !validRegistrationRole(r.role) || !validRegistrationStatus(r.status) || !validVersion(r.version) || typeof r.updatedAt !== "string" || !Number.isFinite(Date.parse(r.updatedAt))) return null;
    registrationIds.add(r.id); registrationKeys.add(`${r.clientId}:${r.email}`);
    registrations.push({ id:r.id, clientId:r.clientId, email:r.email, role:r.role, status:r.status, version:r.version, updatedAt:r.updatedAt });
  }
  return { rootEmail:v.rootEmail, clients, registrations };
}
