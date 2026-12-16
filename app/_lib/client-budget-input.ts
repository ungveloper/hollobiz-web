import { validNewClientId } from "@/app/_lib/client-registry-validation";
import type { AdminClientId } from "@/app/_lib/admin-assistant-preferences";

export const MAX_BUDGET_NANO = "1000000000000000"; // $1,000,000; explicit per-month UI guard
export const isBudgetClient = (v: unknown): v is AdminClientId => v === "hollobiz" || v === "cheongmaek";
export function parseBudgetUsd(value: string): string | null {
  if (value !== value.trim() || !/^(0|[1-9][0-9]{0,6})(\.[0-9]{1,2})?$/.test(value)) return null;
  const [whole, cents = ""] = value.split(".");
  const n = BigInt(whole) * BigInt(1000000000) + BigInt(cents.padEnd(2, "0")) * BigInt(10000000);
  return n <= BigInt(MAX_BUDGET_NANO) ? n.toString() : null;
}
function validNano(v: unknown, capped: boolean): v is string {
  return typeof v === "string" && v === v.trim() && /^(0|[1-9][0-9]{0,18})$/.test(v) && BigInt(v) <= BigInt(capped ? MAX_BUDGET_NANO : "9223372036854775807") && (!capped || BigInt(v) % BigInt(10000000) === BigInt(0));
}
export const isManagedBudgetClient = (v: unknown): v is string => isBudgetClient(v) || validNewClientId(v);
export type BudgetAction = { action: "read" | "verify"; clientId: string } | { action: "save"; clientId: string; monthStart: string; expectedNano: string | null; limitNano: string };
export function parseBudgetAction(v: unknown): BudgetAction | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const b = v as Record<string, unknown>;
  const exact = (...keys: string[]) => Object.keys(b).length === keys.length && keys.every(k => Object.hasOwn(b,k));
  if (!isManagedBudgetClient(b.clientId)) return null;
  if ((b.action === "read" || b.action === "verify") && exact("action","clientId")) return { action:b.action, clientId:b.clientId };
  if (b.action === "save" && exact("action","clientId","monthStart","expectedNano","limitNano") && typeof b.monthStart === "string" && b.monthStart === b.monthStart.trim() && /^[1-9][0-9]{3}-(0[1-9]|1[0-2])-01$/.test(b.monthStart) && (b.expectedNano === null || validNano(b.expectedNano,false)) && validNano(b.limitNano,true)) return { action:"save",clientId:b.clientId,monthStart:b.monthStart,expectedNano:b.expectedNano,limitNano:b.limitNano };
  return null;
}
