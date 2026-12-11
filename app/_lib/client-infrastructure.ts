import "server-only";

import type { AdminClientId } from "@/app/_lib/admin-assistant-preferences";

// Independent configuration slots, even when development credentials are shared.
// A missing or invalid setting never falls back to another client or central Auth.
const clientEnvironment = {
  hollobiz: {
    supabaseUrl: "SUPABASE_URL_HOLLOBIZ",
    supabaseKey: "SUPABASE_PUBLISHABLE_KEY_HOLLOBIZ",
    openaiKey: "OPENAI_API_KEY_HOLLOBIZ",
    openaiModel: "OPENAI_MODEL_HOLLOBIZ",
  },
  cheongmaek: {
    supabaseUrl: "SUPABASE_URL_CHEONGMAEK",
    supabaseKey: "SUPABASE_PUBLISHABLE_KEY_CHEONGMAEK",
    openaiKey: "OPENAI_API_KEY_CHEONGMAEK",
    openaiModel: "OPENAI_MODEL_CHEONGMAEK",
  },
} as const satisfies Record<AdminClientId, {
  supabaseUrl: string;
  supabaseKey: string;
  openaiKey: string;
  openaiModel: string;
}>;

function resolveEnvironment(clientId: unknown) {
  if (clientId !== "hollobiz" && clientId !== "cheongmaek") return null;
  return clientEnvironment[clientId];
}

// These functions resolve configuration only. Callers must authorize the client
// before using it. Publishable keys do not grant privileged database access.
export function getClientSupabaseConfig(clientId: unknown) {
  const names = resolveEnvironment(clientId);
  if (!names) return null;

  const url = process.env[names.supabaseUrl]?.trim();
  const publishableKey = process.env[names.supabaseKey]?.trim();
  if (!url || !publishableKey || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) {
    return null;
  }

  try {
    const project = new URL(url);
    if (
      !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(project.origin) ||
      project.href !== `${project.origin}/`
    ) return null;
    return { url: project.origin, publishableKey };
  } catch {
    return null;
  }
}

export function getClientOpenAIConfig(clientId: unknown) {
  const names = resolveEnvironment(clientId);
  if (!names) return null;

  const apiKey = process.env[names.openaiKey]?.trim();
  const model = process.env[names.openaiModel]?.trim();
  if (!apiKey || !/^sk-[A-Za-z0-9_-]+$/.test(apiKey) ||
      !model || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(model)) {
    return null;
  }
  return { apiKey, model };
}
