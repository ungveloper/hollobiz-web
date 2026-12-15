import "server-only";
import { X509Certificate } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { checkServerIdentity, type PeerCertificate } from "node:tls";
import postgres from "postgres";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import type { AdminClientId } from "@/app/_lib/admin-assistant-preferences";

// Independent budget-management credentials. The existing billing writer is never a fallback.
const ref = (v: string | undefined) => /^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/.exec(v?.trim() ?? "")?.[1];
export function createBudgetManagerConnection(id: AdminClientId) {
  try {
    if (!isBudgetClient(id)) throw Error();
    const refs = { hollobiz: ref(process.env.SUPABASE_URL_HOLLOBIZ), cheongmaek: ref(process.env.SUPABASE_URL_CHEONGMAEK) };
    if (!refs.hollobiz || !refs.cheongmaek || refs.hollobiz === refs.cheongmaek || ref(process.env.NEXT_PUBLIC_SUPABASE_URL) !== refs.hollobiz) throw Error();
    const writers = { hollobiz: new URL(process.env.SUPABASE_DB_URL_HOLLOBIZ ?? ""), cheongmaek: new URL(process.env.SUPABASE_DB_URL_CHEONGMAEK ?? "") };
    const passwords = { hollobiz: process.env.SUPABASE_BUDGET_PASSWORD_HOLLOBIZ, cheongmaek: process.env.SUPABASE_BUDGET_PASSWORD_CHEONGMAEK };
    const all = [...Object.values(passwords), ...Object.values(writers).map(u=>decodeURIComponent(u.password))];
    if (all.some(p=>!p || !/^[a-f0-9]{64}$/.test(p)) || new Set(all).size !== 4) throw Error();
    const uri = writers[id];
    const password = passwords[id];
    const certPath = uri.searchParams.get("sslrootcert");
    if (!password || uri.protocol !== "postgresql:" || !/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(uri.hostname) || uri.port !== "5432" || uri.pathname !== "/postgres" || uri.hash || uri.username !== `${id}_billing_writer.${refs[id]}` || [...uri.searchParams.keys()].length !== 2 || uri.searchParams.getAll("sslmode").length !== 1 || uri.searchParams.get("sslmode") !== "verify-full" || !certPath || !isAbsolute(certPath) || !lstatSync(certPath).isFile()) throw Error();
    const ca = readFileSync(certPath,"utf8"), cert = new X509Certificate(ca), host = uri.hostname;
    if (!cert.ca || Date.parse(cert.validFrom)>Date.now() || Date.parse(cert.validTo)<=Date.now()) throw Error();
    return postgres({host,port:5432,database:"postgres",username:`${id}_budget_manager.${refs[id]}`,password,ssl:{ca,rejectUnauthorized:true,servername:host,checkServerIdentity:(_name:string,peer:PeerCertificate)=>checkServerIdentity(host,peer)},max:1,connect_timeout:10,idle_timeout:5,prepare:false,fetch_types:false,onnotice:()=>undefined});
  } catch { throw new Error("BUDGET_MANAGER_CONFIG_INVALID"); }
}
