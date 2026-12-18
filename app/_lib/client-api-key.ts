import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";

// STEP 07-1: per-client external API keys. The secret is shown once and never stored or logged;
// the central DB keeps only its SHA-256. Scope is fixed to public approved knowledge read.
export type ApiKeyAction =
  | { action: "list"; clientId: string }
  | { action: "issue"; clientId: string; label: string }
  | { action: "revoke"; id: string; expectedVersion: string };
export type ApiKeyRow = { id: string; label: string; scope: "knowledge.read.public"; status: "active" | "revoked"; createdAt: string; revokedAt: string | null; version: string };
export type ApiKeySnapshot = { rootEmail: string; clientId: string; keys: ApiKeyRow[] };
export type GeneratedApiKey = { id: string; key: string; sha256: string };
export const API_KEY_SCOPE = "knowledge.read.public";
export const MAX_ACTIVE_API_KEYS = 5;

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const validApiKeyClient = (v: unknown): v is string => typeof v === "string" && /^[a-z][a-z0-9_]{0,45}$/.test(v) && !v.startsWith("pg_");
// Matches the SQL check: 1..60 code points, trimmed, no control characters.
export const validApiKeyLabel = (v: unknown): v is string => typeof v === "string" && v === v.trim() && [...v].length >= 1 && [...v].length <= 60 && !/[\u0000-\u001f\u007f-\u009f]/.test(v);
const validVersion = (v: unknown): v is string => typeof v === "string" && /^[1-9][0-9]{0,18}$/.test(v) && BigInt(v) <= BigInt("9223372036854775807");
const validTime = (v: unknown): v is string => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));

export function parseApiKeyAction(v: unknown): ApiKeyAction | null {
  if (!object(v)) return null;
  if (v.action === "list" && exact(v, ["action", "clientId"]) && validApiKeyClient(v.clientId)) return { action: "list", clientId: v.clientId };
  if (v.action === "issue" && exact(v, ["action", "clientId", "label"]) && validApiKeyClient(v.clientId) && validApiKeyLabel(v.label)) return { action: "issue", clientId: v.clientId, label: v.label };
  if (v.action === "revoke" && exact(v, ["action", "id", "expectedVersion"]) && typeof v.id === "string" && uuid.test(v.id) && validVersion(v.expectedVersion)) return { action: "revoke", id: v.id, expectedVersion: v.expectedVersion };
  return null;
}

export function parseApiKeySnapshot(v: unknown, clientId?: string): ApiKeySnapshot | null {
  if (!object(v) || v.ok !== true || typeof v.rootEmail !== "string" || v.rootEmail.length > 254 || !validApiKeyClient(v.clientId) || (clientId !== undefined && v.clientId !== clientId) || !Array.isArray(v.keys) || v.keys.length > 1000) return null;
  const keys: ApiKeyRow[] = [], ids = new Set<string>();
  for (const k of v.keys) {
    if (!object(k) || typeof k.id !== "string" || !uuid.test(k.id) || ids.has(k.id) || !validApiKeyLabel(k.label) || k.scope !== API_KEY_SCOPE || (k.status !== "active" && k.status !== "revoked") || !validTime(k.createdAt) || !validVersion(k.version)) return null;
    if (k.status === "active" ? k.revokedAt !== null : !validTime(k.revokedAt)) return null;
    if (Object.keys(k).some(key => !["id", "label", "scope", "status", "createdAt", "revokedAt", "version"].includes(key))) return null;
    ids.add(k.id);
    keys.push({ id: k.id, label: k.label, scope: API_KEY_SCOPE, status: k.status, createdAt: k.createdAt, revokedAt: k.status === "active" ? null : k.revokedAt as string, version: k.version });
  }
  return { rootEmail: v.rootEmail, clientId: v.clientId, keys };
}

// hbk_<32 hex key id>_<43 base64url secret>. The id is not secret; the 256-bit secret is.
export function generateClientApiKey(): GeneratedApiKey {
  const id = randomUUID(), secret = randomBytes(32).toString("base64url");
  return { id, key: `hbk_${id.replaceAll("-", "")}_${secret}`, sha256: createHash("sha256").update(secret, "utf8").digest("hex") };
}

// Used by the external API (STEP 07-2). Returns null for anything that is not exactly one well-formed key.
export function parseClientApiKey(value: unknown): { id: string; sha256: string } | null {
  if (typeof value !== "string") return null;
  const m = /^hbk_([0-9a-f]{32})_([A-Za-z0-9_-]{43})$/.exec(value);
  if (!m) return null;
  const h = m[1];
  return { id: `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`, sha256: createHash("sha256").update(m[2], "utf8").digest("hex") };
}

