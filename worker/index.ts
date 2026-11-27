import {VERSION} from '../src/version.ts';
import {PROTOCOL} from '../src/net/protocol.ts';
export {CoopRoom} from './room.ts';
interface Env { ROOMS: DurableObjectNamespace; ALLOWED_ORIGINS: string }
const ROOM = /^[A-F0-9]{8}$/;
const recent = new Map<string, { count: number; minute: number }>();
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
function allowed(origin: string | null, env: Env): boolean { return origin !== null && env.ALLOWED_ORIGINS.split(',').includes(origin); }
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Browser-provided membership metadata never confers identity in this guest-only server.
    const cleanHeaders = new Headers(request.headers);
    cleanHeaders.delete('X-Jammit-Verified-Player');
    request = new Request(request, {headers: cleanHeaders});

    const url = new URL(request.url), origin = request.headers.get('Origin');
    if (url.pathname === '/health' && request.method === 'GET') return reply({ version: VERSION, protocol: PROTOCOL, capacity: 3, service: 'signaling-and-chat', gameAuthority: 'browser-lockstep', identity: 'guest-slots' });
    if (!allowed(origin, env)) return reply({ error: 'origin_rejected' }, 403);
    const cors = { 'Access-Control-Allow-Origin': origin!, 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Game-Protocol, X-Game-Build', Vary: 'Origin' };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if(request.method==='POST'&&(request.headers.get('X-Game-Protocol')!==PROTOCOL||request.headers.get('X-Game-Build')!==VERSION))return Response.json({error:'version_required',version:VERSION},{status:426,headers:{...cors,'Cache-Control':'no-store'}});
    let response: Response;
    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      // Best-effort per-isolate limit; not a global anti-abuse guarantee.
      const minute = Math.floor(Date.now() / 60000);
      const ip = request.headers.get('CF-Connecting-IP') || 'local';
      const key = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip + minute)))].slice(0, 8).join('-');
      for (const [k, v] of recent) if (v.minute !== minute) recent.delete(k);
      const row = recent.get(key) || { count: 0, minute };
      if (++row.count > 5 || recent.size >= 2048) response = reply({ error: 'rate_limited' }, 429);
      else {
        recent.set(key, row);
        const id = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
        response = await env.ROOMS.get(env.ROOMS.idFromName(id)).fetch(new Request('https://internal/init', { method: 'POST' }));
        const body = await response.json() as Record<string, unknown>;
        response = reply({ ...body, room: id }, response.status);
      }
    } else {
      const match = /^\/api\/rooms\/([A-F0-9]{8})\/(join|ws)$/.exec(url.pathname);
      if (!match || !ROOM.test(match[1]) || (match[2] === 'join' ? request.method !== 'POST' : request.method !== 'GET')) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers: cors });
      response = await env.ROOMS.get(env.ROOMS.idFromName(match[1])).fetch(new Request('https://internal/' + match[2], request));
    }
    if (response.status === 101) return response;
    const headers = new Headers(response.headers); for (const [k, v] of Object.entries(cors)) headers.set(k, v);
    return new Response(response.body, { status: response.status, headers });
  },
};
