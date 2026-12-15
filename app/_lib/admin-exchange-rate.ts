import "server-only";

export type UsdKrwRate = { date: string; rate: number; cachedAfterFailure: boolean };
const url = "https://api.frankfurter.dev/v2/rate/USD/KRW";
const hour = 3600000;
let last: UsdKrwRate | null = null;
let next = 0;
let pending: Promise<UsdKrwRate | null> | null = null;
function validDate(date: unknown, now: number): date is string {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const t = Date.parse(date + "T00:00:00Z");
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0,10)!==date) return false;
  const today = new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
  return date <= today && now-t <= 7*24*hour;
}
export function parseUsdKrw(value: unknown, now = Date.now()): UsdKrwRate | null {
  if (!value || typeof value !== "object") return null;
  const x = value as Record<string, unknown>;
  if (x.base !== "USD" || x.quote !== "KRW" || !validDate(x.date,now) || typeof x.rate !== "number" || !Number.isFinite(x.rate) || x.rate < 100 || x.rate > 10000) return null;
  return {date:x.date,rate:x.rate,cachedAfterFailure:false};
}
export async function getUsdKrwRate(): Promise<UsdKrwRate | null> {
  const now = Date.now();
  if (pending) return pending;
  if (now < next) return last && validDate(last.date,now) ? last : null;
  pending = (async()=>{
    try {
      const response = await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(3500),headers:{Accept:"application/json"}});
      if (!response.ok) throw Error();
      const rate = parseUsdKrw(await response.json());
      if (!rate) throw Error();
      last = rate; next = Date.now()+hour;
    } catch {
      last = last && validDate(last.date,Date.now()) ? {...last,cachedAfterFailure:true} : null;
      next = Date.now()+5*60000;
    }
    return last;
  })();
  try { return await pending; } finally { pending=null; }
}
