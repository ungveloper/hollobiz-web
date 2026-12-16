import { validNewClientId } from "@/app/_lib/client-registry-validation";
// Shared option definitions; these are preferences, not authorization grants.
export const ADMIN_CLIENTS = [
  { value: "hollobiz", label: "홀로기업" },
  { value: "cheongmaek", label: "청맥병원" },
] as const;

export const ADMIN_MINIMUM_ROLES = [
  { value: "owner", label: "대표 관리자" },
  { value: "admin", label: "일반 관리자" },
  { value: "staff", label: "직원" },
  { value: "public", label: "일반 사용자" },
] as const;

export type AdminClientId = (typeof ADMIN_CLIENTS)[number]["value"];
export type AdminMinimumRole = (typeof ADMIN_MINIMUM_ROLES)[number]["value"];
export type AdminClientOption = { value: string; label: string };
export type AdminAssistantPreferences = {
  clientId: string;
  minimumRole: AdminMinimumRole;
};

export const DEFAULT_ADMIN_ASSISTANT_PREFERENCES: AdminAssistantPreferences = {
  clientId: "hollobiz",
  minimumRole: "owner",
};

export function parseAdminAssistantPreferences(value: unknown, allowNew = false): AdminAssistantPreferences | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  const client = ADMIN_CLIENTS.find((item) => item.value === candidate.clientId);
  const role = ADMIN_MINIMUM_ROLES.find((item) => item.value === candidate.minimumRole);
  const id = client?.value ?? (allowNew && validNewClientId(candidate.clientId) ? candidate.clientId : null);
  return id && role ? { clientId: id, minimumRole: role.value } : null;
}
