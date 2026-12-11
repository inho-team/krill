import { applyD1Migrations, reset, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import worker from "../src/index";

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const pkcs8Prefix = Buffer.from("302e020100300506032b657004220420", "hex");
function daemon(seed: number) {
  const key = createPrivateKey({
    key: Buffer.concat([pkcs8Prefix, Buffer.alloc(32, seed)]),
    format: "der",
    type: "pkcs8",
  });
  const { x: publicKey } = createPublicKey(key).export({ format: "jwk" });
  if (!publicKey) throw new Error("Missing test public key");
  return { key, publicKey };
}

const primary = daemon(7);
const other = daemon(8);
const vectorBody = '{"handle":"AAAAAAAAAAAAAAAAAAAAAA","kind":"blocked","term":"term_1"}';
const vectorSignature =
  "pDewFM9zWJ-AuZQcp9wljnX1Lt0vzZ_ajli87skh4uGOpsdX1KxjMBUhS2DSvCsXRVNprbvJW3DTsl5PHUNwDA";
const oauth = "https://oauth2.googleapis.com";
const fcm = "https://fcm.googleapis.com";
const sendPath = "/v1/projects/test-project/messages:send";
type FetchHandler = (request: Request) => Response | Promise<Response>;
const pending = new Map<string, FetchHandler[]>();
const unexpected: string[] = [];
const outbound = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const handler = pending.get(request.url)?.shift();
  if (!handler || request.method !== "POST") {
    unexpected.push(`${request.method} ${request.url}`);
    throw new Error("Unexpected outbound request");
  }
  return handler(request);
});
let serviceAccount: string;
let privatePem: string;
let testId = 0;
const sourceIp = "192.0.2.1";

function fakeRateLimit(maximum: number) {
  const counts = new Map<string, number>();
  return {
    async limit({ key }: { key: string }) {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= maximum };
    },
  };
}

let rates: { REGISTER_RATE_LIMIT: ReturnType<typeof fakeRateLimit>; SEND_RATE_LIMIT: ReturnType<typeof fakeRateLimit> };

beforeAll(() => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
});

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  outbound.mockClear();
  vi.stubGlobal("fetch", outbound);
  rates = { REGISTER_RATE_LIMIT: fakeRateLimit(10), SEND_RATE_LIMIT: fakeRateLimit(60) };
  vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
  serviceAccount = JSON.stringify({
    client_email: `test-${testId++}@example.invalid`,
    private_key: privatePem,
    project_id: "test-project",
  });
});

afterEach(async () => {
  try {
    expect(unexpected).toEqual([]);
    for (const [url, handlers] of pending) expect(handlers, url).toHaveLength(0);
  } finally {
    pending.clear();
    unexpected.length = 0;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await reset();
  }
});

function request(path: string, init: RequestInit, ip = sourceIp) {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", ip);
  const req = new Request(new URL(path, "https://gateway.example.invalid"), { ...init, headers });
  return worker.fetch(req, { DB: env.DB, FCM_SERVICE_ACCOUNT: serviceAccount, ...rates });
}

function register(token = "test-token", daemon_key = primary.publicKey, platform = "android", ip = sourceIp) {
  return request("/v1/handles", { method: "POST", body: JSON.stringify({ platform, token, daemon_key }) }, ip);
}

async function registered(token?: string): Promise<string> {
  const response = await register(token);
  expect(response.status).toBe(201);
  return (await response.json<{ handle: string }>()).handle;
}

const unixTime = () => Math.floor(Date.now() / 1000);
function signBody(body: string, time: number, nonce: string, signer = primary) {
  const hash = createHash("sha256").update(body).digest("hex");
  return sign(null, Buffer.from(`krill-push-v1\n${time}\n${nonce}\n${hash}`), signer.key)
    .toString("base64url");
}

function send(handle: string, options: {
  signer?: typeof primary;
  kind?: string;
  term?: string;
  time?: number;
  nonce?: string;
  signature?: string;
  ip?: string;
  kind?: string;
  term?: string;
} = {}) {
  const { signer = primary, time = unixTime(), nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url") } = options;
  const body = JSON.stringify({ handle, kind: options.kind ?? "blocked", term: options.term ?? "term_1" });
  return request("/v1/send", {
    method: "POST",
    body,
    headers: {
      "X-Krill-Key": signer.publicKey,
      "X-Krill-Time": String(time),
      "X-Krill-Nonce": nonce,
      "X-Krill-Signature": options.signature ?? signBody(body, time, nonce, signer),
    },
  }, options.ip);
}

function mockOAuth(token = "test-access-token") {
  expectOutbound(`${oauth}/token`, () => Response.json({ access_token: token, expires_in: 3600 }));
}

function expectOutbound(url: string, handler: FetchHandler) {
  const handlers = pending.get(url) ?? [];
  handlers.push(handler);
  pending.set(url, handlers);
}

function mockDelivery(times = 1, status = 200, body = {}, bearer?: string) {
  for (let i = 0; i < times; i++) {
    expectOutbound(fcm + sendPath, (request) => {
      if (bearer) expect(request.headers.get("Authorization")).toBe(`Bearer ${bearer}`);
      return Response.json(body, { status });
    });
  }
}

test("register_returns_stable_handle", async () => {
  const handles = await Promise.all([registered(), registered()]);
  expect(handles[0]).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(handles[0]).toBe(handles[1]);
  expect(await registered()).toBe(handles[0]);
});

test("register_rejects_bad_key_and_platform", async () => {
  expect((await register("test-token", primary.publicKey, "ios")).status).toBe(400);
  expect((await register("test-token", Buffer.alloc(31).toString("base64url"))).status).toBe(400);
});

test("register_enforces_token_alphabet_and_byte_limit", async () => {
  for (const token of ["", "a".repeat(4097), "a/b", "a\n", "é"]) {
    expect((await register(token)).status).toBe(400);
  }
  expect((await register("a".repeat(4092) + "0:_-")).status).toBe(201);
});

test("register_limit_is_per_source_ip", async () => {
  for (let i = 0; i < 10; i++) expect((await register()).status).toBe(201);
  expect((await register()).status).toBe(429);
  expect((await register("test-token", primary.publicKey, "android", "192.0.2.2")).status).toBe(201);
});

test("send_limit_is_per_source_ip_before_nonce_recording", async () => {
  const handle = await registered();
  for (let i = 0; i < 60; i++) {
    expect((await send(handle, { signature: vectorSignature })).status).toBe(401);
  }
  const nonce = Buffer.alloc(16, 42).toString("base64url");
  expect((await send(handle, { nonce })).status).toBe(429);
  mockOAuth();
  mockDelivery();
  expect((await send(handle, { nonce, ip: "192.0.2.2" })).status).toBe(202);
});

test("global_limit_rejects_a_new_daemon_without_recording_nonce", async () => {
  const handle = await registered();
  const window = Math.floor(unixTime() / 3600);
  await env.DB.prepare("INSERT INTO counters VALUES ('global', ?, 4999)").bind(window).run();
  mockOAuth();
  mockDelivery();
  expect((await send(handle)).status).toBe(202);
  const response = await register("other-token", other.publicKey);
  const { handle: otherHandle } = await response.json<{ handle: string }>();
  const nonce = Buffer.alloc(16, 43).toString("base64url");
  expect((await send(otherHandle, { signer: other, nonce })).status).toBe(429);
  expect(await env.DB.prepare("SELECT nonce FROM nonces WHERE nonce = ?").bind(nonce).first()).toBeNull();
});

test("expired_handles_are_pruned_and_active_sends_refresh_last_used", async () => {
  const expired = await registered("expired-token");
  const active = await registered("active-token");
  const now = unixTime();
  const day = 86400;
  await env.DB.prepare("UPDATE handles SET last_used_at = ? WHERE handle = ?").bind(now - 31 * day, expired).run();
  await env.DB.prepare("UPDATE handles SET last_used_at = ? WHERE handle = ?").bind(now - 30 * day, active).run();
  mockOAuth();
  mockDelivery();
  expect((await send(active)).status).toBe(202);
  expect((await send(expired)).status).toBe(404);
  expect(await env.DB.prepare("SELECT last_used_at FROM handles WHERE handle = ?").bind(active).first("last_used_at")).toBe(now);
});

test("send_signed_request_calls_fcm_with_data_only", async () => {
  const handle = await registered();
  mockOAuth();
  expectOutbound(fcm + sendPath, async (request) => {
    expect(request.headers.get("Authorization")).toBe("Bearer test-access-token");
    expect(await request.json()).toEqual({
      message: {
        token: "test-token",
        android: { priority: "high" },
        data: { v: "1", kind: "blocked", term: "term_1", daemon: primary.publicKey.slice(0, 22) },
      },
    });
    return Response.json({});
  });
  expect((await send(handle)).status).toBe(202);
});

test("accepts_inbox_kind", async () => {
  const handle = await registered();
  mockOAuth();
  expectOutbound(fcm + sendPath, async (request) => {
    expect(await request.json()).toMatchObject({
      message: { data: { kind: "inbox", term: "i42" } },
    });
    return Response.json({});
  });
  expect((await send(handle, { kind: "inbox", term: "i42" })).status).toBe(202);
});

test("rejects_unknown_kind", async () => {
  expect((await send(await registered(), { kind: "unknown" })).status).toBe(400);
  expect(outbound).not.toHaveBeenCalled();
});

test("accepts decision kind", async () => {
  const handle = await registered();
  mockOAuth();
  expectOutbound(fcm + sendPath, async (request) => {
    const { message } = await request.json<{ message: { data: Record<string, string> } }>();
    expect(message.data).toEqual({
      v: "1",
      kind: "decision",
      term: "d42",
      daemon: primary.publicKey.slice(0, 22),
    });
    return Response.json({});
  });
  expect((await send(handle, { kind: "decision", term: "d42" })).status).toBe(202);
});

test("signature_matches_gateway_vector", () => {
  expect(signBody(vectorBody, 1_700_000_000, Buffer.alloc(16, 9).toString("base64url"))).toBe(vectorSignature);
});

test("send_with_other_daemon_key_is_forbidden", async () => {
  expect((await send(await registered(), { signer: other })).status).toBe(403);
  expect(outbound).not.toHaveBeenCalled();
});

test("bad_signature_rejected", async () => {
  expect((await send(await registered(), { signature: vectorSignature })).status).toBe(401);
});

test("stale_timestamp_rejected", async () => {
  const handle = await registered();
  expect((await send(handle, { time: unixTime() - 301 })).status).toBe(401);
  expect((await send(handle, { time: unixTime() + 310 })).status).toBe(401);
});

test("replayed_nonce_rejected", async () => {
  const handle = await registered();
  const nonce = Buffer.alloc(16, 5).toString("base64url");
  mockOAuth();
  mockDelivery();
  const statuses = await Promise.all([send(handle, { nonce }), send(handle, { nonce })]);
  expect(statuses.map(({ status }) => status).sort()).toEqual([202, 409]);
  expect(await env.DB.prepare("SELECT count FROM counters WHERE key = ?").bind(`handle:${handle}`).first("count")).toBe(1);
});

test("per_handle_limit_returns_429", async () => {
  const handle = await registered();
  mockOAuth();
  mockDelivery(30);
  for (let i = 0; i < 30; i++) expect((await send(handle)).status).toBe(202);
  expect((await send(handle)).status).toBe(429);
});

test("per_daemon_limit_returns_429", async () => {
  const handles = await Promise.all([0, 1, 2, 3, 4].map((i) => registered(`token-${i}`)));
  mockOAuth();
  mockDelivery(120);
  for (const [index, handle] of handles.slice(0, 4).entries()) {
    for (let i = 0; i < 30; i++) expect((await send(handle, { ip: `192.0.2.${index + 2}` })).status).toBe(202);
  }
  expect((await send(handles[4])).status).toBe(429);
});

test("unregistered_token_deletes_handle", async () => {
  const handle = await registered();
  mockOAuth();
  mockDelivery(1, 404, {
    error: {
      details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: "UNREGISTERED" }],
    },
  });
  expect((await send(handle)).status).toBe(410);
  expect((await send(handle)).status).toBe(404);
});

test("fcm_401_discards_cached_token_and_retries_with_fresh_credentials", async () => {
  const handle = await registered();
  mockOAuth();
  mockDelivery();
  expect((await send(handle)).status).toBe(202);

  mockDelivery(1, 401, {}, "test-access-token");
  mockOAuth("refreshed-access-token");
  mockDelivery(1, 200, {}, "refreshed-access-token");
  expect((await send(handle)).status).toBe(202);
});

test("fcm_401_retries_only_once", async () => {
  const handle = await registered();
  mockOAuth();
  mockOAuth("refreshed-access-token");
  mockDelivery(2, 401);
  expect((await send(handle)).status).toBe(502);
  expect(outbound).toHaveBeenCalledTimes(4);
});

test.each([
  ["INVALID_ARGUMENT", 400],
  ["SENDER_ID_MISMATCH", 403],
] as const)("fcm_%s_deletes_handle", async (errorCode, status) => {
  const handle = await registered();
  mockOAuth();
  mockDelivery(1, status, {
    error: {
      details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode }],
    },
  });
  expect((await send(handle)).status).toBe(410);
  expect((await send(handle)).status).toBe(404);
});

test("fcm_invalid_payload_does_not_delete_the_handle", async () => {
  const handle = await registered();
  mockOAuth();
  mockDelivery(1, 400, {
    error: {
      status: "INVALID_ARGUMENT",
      details: [{
        "@type": "type.googleapis.com/google.rpc.BadRequest",
        fieldViolations: [{ field: "message.data.unknown" }],
      }],
    },
  });
  expect((await send(handle)).status).toBe(502);
  mockDelivery();
  expect((await send(handle)).status).toBe(202);
});

test("delete_handle", async () => {
  const handle = await registered();
  expect((await request(`/v1/handles/${handle}`, { method: "DELETE" })).status).toBe(204);
  expect((await send(handle)).status).toBe(404);
});
