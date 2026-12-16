export const clientRoleLabel = { owner: "대표 관리자", admin: "일반 관리자", staff: "직원", public: "일반 사용자" } as const;
export type LowerRole = "staff" | "public";
export type RegistrationStatus = "pending" | "inactive";
export type UserRegistration = { id: string; clientId: string; email: string; role: LowerRole; status: RegistrationStatus; version: string; linked: boolean };
export type UserAction = { action: "list"; clientId: string } | { action: "create"; clientId: string; email: string; role: LowerRole } | { action: "update"; clientId: string; id: string; role: LowerRole; status: RegistrationStatus; version: string };
const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const clientId = (x: unknown): x is string => typeof x === "string" && /^[a-z][a-z0-9_]{0,45}$/.test(x) && !x.startsWith("pg_");
const uuid = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const version = (x: unknown): x is string => typeof x === "string" && /^[1-9][0-9]{0,18}$/.test(x) && BigInt(x) <= BigInt("9223372036854775807");
const role = (x: unknown): x is LowerRole => x === "staff" || x === "public";
const status = (x: unknown): x is RegistrationStatus => x === "pending" || x === "inactive";
export function normalizeClientUserEmail(x: unknown): string | null {
  if (typeof x !== "string" || x.length > 512) return null;
  const v = x.trim().toLowerCase();
  return v.length <= 254 && v.split("@")[0].length <= 64 && /^[a-z0-9_+%-]+([.][a-z0-9_+%-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$/.test(v) ? v : null;
}
const exact = (x: Record<string, unknown>, keys: string[]) => Object.keys(x).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(x,k));
export function parseUserAction(x: unknown): UserAction | null {
  if (!obj(x) || !clientId(x.clientId)) return null;
  const base = { clientId: x.clientId };
  if (x.action === "list" && exact(x,["action","clientId"])) return { action: "list", ...base };
  if (x.action === "create" && exact(x,["action","clientId","email","role"]) && role(x.role)) {
    const email = normalizeClientUserEmail(x.email);
    if (email) return { action: "create", ...base, email, role: x.role };
  }
  if (x.action === "update" && exact(x,["action","clientId","id","role","status","version"]) && uuid(x.id) && role(x.role) && status(x.status) && version(x.version)) return { action: "update", ...base, id:x.id, role:x.role, status:x.status, version:x.version };
  return null;
}
export function parseUserRegistrations(x: unknown, expected: string): UserRegistration[] | null {
  if (!obj(x) || x.ok !== true || x.clientId !== expected || !Array.isArray(x.registrations)) return null;
  const seen = new Set<string>(), emails = new Set<string>();
  const result: UserRegistration[] = [];
  for (const r of x.registrations) {
    if (!obj(r) || r.clientId !== expected || !uuid(r.id) || seen.has(r.id) || typeof r.email !== "string" || normalizeClientUserEmail(r.email) !== r.email || emails.has(r.email) || !role(r.role) || !status(r.status) || !version(r.version) || typeof r.linked !== "boolean") return null;
    seen.add(r.id); emails.add(r.email);
    result.push({id:r.id,clientId:expected,email:r.email,role:r.role,status:r.status,version:r.version,linked:r.linked});
  }
  return result;
}
