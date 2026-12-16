import "server-only";
import { X509Certificate } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { checkServerIdentity, type PeerCertificate } from "node:tls";
import postgres from "postgres";
import { validNewClientId } from "@/app/_lib/client-registry-validation";
import { estimateAdminRequestReservation } from "@/app/_lib/openai-pricing";

const ref = (v: string | undefined) => /^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/.exec(v ?? "")?.[1];
const passwordPattern = /^[a-f0-9]{64}$/;
const prefixes = ["SUPABASE_URL_", "SUPABASE_PUBLISHABLE_KEY_", "SUPABASE_DB_URL_", "SUPABASE_BUDGET_PASSWORD_", "OPENAI_API_KEY_", "OPENAI_MODEL_"] as const;

// This is a configuration resolver, NOT authorization. Call only after the central registry check.
// Never return this object to the browser. New clients never use existing or generic slots.
export function resolveNewClientRuntime(id: unknown, env: NodeJS.ProcessEnv = process.env) {
  if (!validNewClientId(id)) return null;
  try {
    const keys = prefixes.map(prefix => prefix + id.toUpperCase());
    const [url, publishableKey, dbUrl, managerPassword, apiKey, model] = keys.map(k => env[k]);
    const project = ref(url), central = ref(env.NEXT_PUBLIC_SUPABASE_URL), legacy = ref(env.SUPABASE_URL_CHEONGMAEK);
    if (!project || project.length !== 20 || !central || central !== ref(env.SUPABASE_URL_HOLLOBIZ) || !legacy || legacy === central || project === central || project === legacy ||
        !publishableKey || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey) || !apiKey || !/^sk-[A-Za-z0-9_-]+$/.test(apiKey) ||
        !model || estimateAdminRequestReservation(model) === null || !dbUrl || !managerPassword || !passwordPattern.test(managerPassword)) return null;
    const uri = new URL(dbUrl), writerPassword = decodeURIComponent(uri.password), certPath = uri.searchParams.get("sslrootcert");
    if (uri.protocol !== "postgresql:" || !/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(uri.hostname) || uri.port !== "5432" || uri.pathname !== "/postgres" || uri.hash ||
        uri.username !== `${id}_billing_writer.${project}` || !passwordPattern.test(writerPassword) || writerPassword === managerPassword ||
        [...uri.searchParams.keys()].length !== 2 || uri.searchParams.getAll("sslmode").length !== 1 || uri.searchParams.get("sslmode") !== "verify-full" ||
        !certPath || !isAbsolute(certPath) || /[\r\n\0]/.test(certPath) || !lstatSync(certPath).isFile()) return null;
    for (const [key, value] of Object.entries(env)) {
      if (keys.includes(key) || !value) continue;
      if (key.startsWith("SUPABASE_URL_") && ref(value) === project) return null;
      if (key.startsWith("SUPABASE_DB_URL_")) {
        const other = decodeURIComponent(new URL(value).password);
        if (other === writerPassword || other === managerPassword) return null;
      }
      if ((key.startsWith("SUPABASE_BUDGET_PASSWORD_") || key === "SUPABASE_INSTALL_SYNC_PASSWORD") && (value === writerPassword || value === managerPassword)) return null;
      if ((key.startsWith("OPENAI_API_KEY") || key === "NEXT_PUBLIC_OPENAI_API_KEY") && value === apiKey) return null;
      if ((key.startsWith("SUPABASE_PUBLISHABLE_KEY_") || key === "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") && value === publishableKey) return null;
    }
    const ca = readFileSync(certPath, "utf8"), cert = new X509Certificate(ca);
    if (!cert.ca || Date.parse(cert.validFrom) > Date.now() || Date.parse(cert.validTo) <= Date.now()) return null;
    return { id, project, host: uri.hostname, writerPassword, managerPassword, ca, apiKey, model, publishableKey };
  } catch { return null; }
}
export type NewClientRuntime = NonNullable<ReturnType<typeof resolveNewClientRuntime>>;
export function createNewClientRuntimeConnection(config: NewClientRuntime, kind: "writer" | "manager") {
  if (kind !== "writer" && kind !== "manager") throw Error("DB_CONFIG_INVALID");
  const role = `${config.id}_${kind === "writer" ? "billing_writer" : "budget_manager"}`;
  const host = config.host;
  return postgres({host, port:5432, database:"postgres", username:`${role}.${config.project}`, password:kind === "writer" ? config.writerPassword : config.managerPassword,
    ssl:{ca:config.ca,rejectUnauthorized:true,servername:host,checkServerIdentity:(_name:string,peer:PeerCertificate)=>checkServerIdentity(host,peer)},
    max:1,connect_timeout:10,idle_timeout:5,prepare:false,fetch_types:false,onnotice:()=>undefined});
}
