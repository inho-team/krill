import { sendFcm, type PushKind } from "./fcm";
import { reserveSend } from "./limits";
import { b64url, decodeB64url, verify } from "./verify";

const handlePath = /^\/v1\/handles\/([A-Za-z0-9_-]{22})$/;
const maxRequestBytes = 8 * 1024;
const handleLifetime = 30 * 24 * 60 * 60;
const respond = (status: number) => new Response(null, { status });

async function readBody(request: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const buffer = new Uint8Array(maxRequestBytes);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return buffer.subarray(0, length);
    if (length + value.length > buffer.length) {
      await reader.cancel();
      return null;
    }
    buffer.set(value, length);
    length += value.length;
  }
}

function parseObject(body: Uint8Array): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

async function register(db: D1Database, body: Record<string, unknown>, now: number): Promise<Response> {
  const { platform, token, daemon_key: key } = body;
  if (platform !== "android" || typeof token !== "string" || !token || token.length > 4096 ||
      /[^A-Za-z0-9:_-]/.test(token) ||
      typeof key !== "string" || !decodeB64url(key, 32)) return respond(400);
  await expiredHandles(db, now).run();
  const handle = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const row = await db.prepare(`
    INSERT INTO handles (handle, platform, token, daemon_key, created_at, last_used_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)
    ON CONFLICT(token, daemon_key) DO UPDATE SET last_used_at = MAX(handles.last_used_at, excluded.last_used_at)
    RETURNING handle
  `).bind(handle, platform, token, key, now).first<{ handle: string }>();
  return Response.json(row, { status: 201 });
}

function pushKind(value: unknown): value is PushKind {
  return value === "blocked" || value === "decision" || value === "done" || value === "inbox" || value === "test";
}

async function send(env: Env, headers: Headers, raw: Uint8Array<ArrayBuffer>, body: Record<string, unknown>, now: number) {
  const { handle, kind, term } = body;
  if (typeof handle !== "string" || !decodeB64url(handle, 16) ||
      !pushKind(kind) || typeof term !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(term)) return respond(400);
  const signed = await verify(headers, raw, now);
  if (!signed) return respond(401);
  await expiredHandles(env.DB, now).run();
  const row = await env.DB.prepare("SELECT token, daemon_key FROM handles WHERE handle = ?")
    .bind(handle).first<{ token: string; daemon_key: string }>();
  if (!row) return respond(404);
  if (row.daemon_key !== signed.key) return respond(403);
  const rejected = await reserveSend(env.DB, handle, signed.key, signed.nonce, now);
  if (rejected) return respond(rejected);

  const outcome = await sendFcm(env.FCM_SERVICE_ACCOUNT, row.token, signed.key, kind, term)
    .catch(() => "failed");
  if (outcome === "accepted") return respond(202);
  if (outcome === "gone") {
    await env.DB.prepare("DELETE FROM handles WHERE handle = ?").bind(handle).run();
    return respond(410);
  }
  return respond(502);
}

async function route(request: Request, env: Env): Promise<Response> {
  const path = new URL(request.url).pathname;
  const now = Math.floor(Date.now() / 1000);
  if (request.method === "DELETE") {
    const handle = handlePath.exec(path)?.[1];
    if (handle && decodeB64url(handle, 16)) {
      await env.DB.batch([
        expiredHandles(env.DB, now),
        env.DB.prepare("DELETE FROM handles WHERE handle = ?").bind(handle),
      ]);
      return respond(204);
    }
  }
  if (request.method !== "POST" || (path !== "/v1/handles" && path !== "/v1/send")) return respond(404);
  const limiter = path === "/v1/handles" ? env.REGISTER_RATE_LIMIT : env.SEND_RATE_LIMIT;
  const key = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!(await limiter.limit({ key })).success) return respond(429);

  const raw = await readBody(request);
  const body = raw && parseObject(raw);
  if (!raw || !body) return respond(400);
  return path === "/v1/handles" ? register(env.DB, body, now) : send(env, request.headers, raw, body, now);
}

function expiredHandles(db: D1Database, now: number) {
  return db.prepare("DELETE FROM handles WHERE last_used_at < ?").bind(now - handleLifetime);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await route(request, env);
    } catch {
      console.error("Push gateway request failed");
      return respond(500);
    }
  },
} satisfies ExportedHandler<Env>;
