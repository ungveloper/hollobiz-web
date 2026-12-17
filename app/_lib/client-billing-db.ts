import "server-only";

import { X509Certificate } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { checkServerIdentity, type PeerCertificate } from "node:tls";
import postgres from "postgres";
import type { AdminClientId } from "@/app/_lib/admin-assistant-preferences";

// Server only. No fallback to another client or the central Auth database.
const envNames = {
  hollobiz: { url: "SUPABASE_URL_HOLLOBIZ", db: "SUPABASE_DB_URL_HOLLOBIZ" },
  cheongmaek: { url: "SUPABASE_URL_CHEONGMAEK", db: "SUPABASE_DB_URL_CHEONGMAEK" },
} as const;

function projectRef(value: string | undefined) {
  return /^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/.exec(value?.trim() ?? "")?.[1];
}

export type LegacyBillingBinding = Readonly<{id:AdminClientId;project:string;host:string;username:string;password:string;ca:string}>;
// Resolve once for customer admission; the settlement must use the reserved tenant,
// even if the environment or authorization changes during provider generation.
export function resolveLegacyBillingBinding(clientId: AdminClientId): LegacyBillingBinding {
  if (clientId !== "hollobiz" && clientId !== "cheongmaek") throw new Error("DB_CONFIG_INVALID");
  try {
    const refs = {
      hollobiz: projectRef(process.env[envNames.hollobiz.url]),
      cheongmaek: projectRef(process.env[envNames.cheongmaek.url]),
    };
    if (!refs.hollobiz || !refs.cheongmaek || refs.hollobiz === refs.cheongmaek ||
        projectRef(process.env.NEXT_PUBLIC_SUPABASE_URL) !== refs.hollobiz) {
      throw new Error("Invalid project mapping");
    }
    const raw = process.env[envNames[clientId].db];
    if (!raw) throw new Error("Missing DB URL");
    const uri = new URL(raw);
    const role = `${clientId}_billing_writer`;
    const password = decodeURIComponent(uri.password);
    const certPath = uri.searchParams.get("sslrootcert");
    const params = [...uri.searchParams.keys()];
    if (uri.protocol !== "postgresql:" ||
        !/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(uri.hostname) ||
        uri.port !== "5432" || uri.pathname !== "/postgres" || uri.hash ||
        uri.username !== `${role}.${refs[clientId]}` || !/^[a-f0-9]{64}$/.test(password) ||
        params.length !== 2 || uri.searchParams.getAll("sslmode").length !== 1 ||
        uri.searchParams.get("sslmode") !== "verify-full" ||
        !certPath || !isAbsolute(certPath) || !lstatSync(certPath).isFile()) {
      throw new Error("Invalid restricted connection settings");
    }
    const otherId = clientId === "hollobiz" ? "cheongmaek" : "hollobiz";
    const otherRaw = process.env[envNames[otherId].db];
    if (!otherRaw || decodeURIComponent(new URL(otherRaw).password) === password) {
      throw new Error("Separate credentials required");
    }
    const ca = readFileSync(certPath, "utf8");
    const cert = new X509Certificate(ca);
    if (!cert.ca || Date.parse(cert.validFrom) > Date.now() || Date.parse(cert.validTo) <= Date.now()) {
      throw new Error("Invalid CA certificate");
    }
    const host = uri.hostname;
    return {id:clientId,project:refs[clientId]!,host,username:uri.username,password,ca};
  } catch {
    // URL parsing and filesystem errors can contain private configuration.
    throw new Error("DB_CONFIG_INVALID");
  }
}

// Trusted server-only binding, derived by the resolver, never browser input.
export function createBoundClientBillingConnection(config:LegacyBillingBinding) {
  try {
  const {id,project,host,username,password,ca}=config;
  if((id!=="hollobiz"&&id!=="cheongmaek")||username!==id+"_billing_writer."+project)throw Error("DB_CONFIG_INVALID");
  return postgres({host,port:5432,database:"postgres",username,password,
    ssl:{ca,rejectUnauthorized:true,servername:host,checkServerIdentity:(_name:string,peer:PeerCertificate)=>checkServerIdentity(host,peer)},
    max:1,connect_timeout:10,idle_timeout:5,prepare:false,fetch_types:false,onnotice:()=>undefined});
  } catch { throw Error("DB_CONFIG_INVALID"); }
}
export function createClientBillingConnection(clientId:AdminClientId) {
  return createBoundClientBillingConnection(resolveLegacyBillingBinding(clientId));
}
