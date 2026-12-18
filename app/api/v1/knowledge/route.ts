import { parseExternalQuery, readExternalPublicKnowledge } from "@/app/_lib/external-knowledge-api";

// STEP 07-2: external server-to-server API. Authorization: Bearer <client API key>.
// No CORS headers: the key must never be placed in a browser. Public-role approved knowledge only.
const headers = { "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff", "Referrer-Policy":"no-referrer" };
const fail = (status:number, code:string, extra:Record<string,string>={}) => Response.json({ ok:false, code }, { status, headers:{ ...headers, ...extra } });
export async function GET(request: Request) {
  try {
    const query = parseExternalQuery(new URL(request.url));
    if (!query) return fail(400,"INVALID_REQUEST");
    const result = await readExternalPublicKnowledge(request.headers.get("authorization"), query);
    if (!result.ok) {
      if (result.status === 401) return fail(401,result.code,{ "WWW-Authenticate":'Bearer realm="hollobiz"' });
      if (result.status === 429) return fail(429,result.code,{ "Retry-After":String(result.retryAfter ?? 60) });
      return fail(result.status,result.code);
    }
    return Response.json({ ok:true, entries:result.entries, nextCursor:result.nextCursor }, { headers });
  } catch { return fail(503,"KNOWLEDGE_UNAVAILABLE"); }
}
