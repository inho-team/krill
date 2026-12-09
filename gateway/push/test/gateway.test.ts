import { applyD1Migrations, env, fetchMock } from "cloudflare:test";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import worker from "../src/index";

declare module "cloudflare:test" {
  interface ProvidedEnv {
    DB: D1Database;
    TEST_MIGRATIONS: D1Migration[];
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
let serviceAccount: string;
let privatePem: string;
let testId = 0;

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
});

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
  serviceAccount = JSON.stringify({
    client_email: `test-${testId++}@example.invalid`,
    private_key: privatePem,
    project_id: "test-project",
  });
  fetchMock.activate();
  fetchMock.disableNetConnect();
});

afterEach(() => {
  try {
    fetchMock.assertNoPendingInterceptors();
  } finally {
    vi.restoreAllMocks();
    fetchMock.deactivate();
  }
});

function request(path: string, init: RequestInit) {
  const req = new Request(new URL(path, "https://gateway.example.invalid"), init);
  return worker.fetch(req, { DB: env.DB, FCM_SERVICE_ACCOUNT: serviceAccount });
}

function register(token = "test-token", daemon_key = primary.publicKey, platform = "android") {
  return request("/v1/handles", { method: "POST", body: JSON.stringify({ platform, token, daemon_key }) });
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
  time?: number;
  nonce?: string;
  signature?: string;
} = {}) {
  const { signer = primary, time = unixTime(), nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url") } = options;
  const body = JSON.stringify({ handle, kind: "blocked", term: "term_1" });
  return request("/v1/send", {
    method: "POST",
    body,
    headers: {
      "X-Krill-Key": signer.publicKey,
      "X-Krill-Time": String(time),
      "X-Krill-Nonce": nonce,
      "X-Krill-Signature": options.signature ?? signBody(body, time, nonce, signer),
    },
  });
}

function mockOAuth() {
  fetchMock.get(oauth).intercept({ path: "/token", method: "POST" })
    .reply(200, { access_token: "test-access-token", expires_in: 3600 });
}

function mockDelivery(times = 1) {
  fetchMock.get(fcm).intercept({ path: sendPath, method: "POST" }).reply(200, {}).times(times);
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

test("send_signed_request_calls_fcm_with_data_only", async () => {
  const handle = await registered();
  mockOAuth();
  fetchMock.get(fcm).intercept({
    path: sendPath,
    method: "POST",
    headers: { authorization: "Bearer test-access-token" },
  }).reply((options) => {
    expect(JSON.parse(String(options.body))).toEqual({
      message: {
        token: "test-token",
        android: { priority: "high" },
        data: { v: "1", kind: "blocked", term: "term_1", daemon: primary.publicKey.slice(0, 8) },
      },
    });
    return { statusCode: 200, data: {} };
  });
  expect((await send(handle)).status).toBe(202);
});

test("signature_matches_gateway_vector", () => {
  expect(signBody(vectorBody, 1_700_000_000, Buffer.alloc(16, 9).toString("base64url"))).toBe(vectorSignature);
});

test("send_with_other_daemon_key_is_forbidden", async () => {
  const outbound = vi.spyOn(globalThis, "fetch");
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
  for (const handle of handles.slice(0, 4)) {
    for (let i = 0; i < 30; i++) expect((await send(handle)).status).toBe(202);
  }
  expect((await send(handles[4])).status).toBe(429);
});

test("unregistered_token_deletes_handle", async () => {
  const handle = await registered();
  mockOAuth();
  fetchMock.get(fcm).intercept({ path: sendPath, method: "POST" }).reply(404, {
    error: {
      details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: "UNREGISTERED" }],
    },
  });
  expect((await send(handle)).status).toBe(410);
  expect((await send(handle)).status).toBe(404);
});

test("delete_handle", async () => {
  const handle = await registered();
  expect((await request(`/v1/handles/${handle}`, { method: "DELETE" })).status).toBe(204);
  expect((await send(handle)).status).toBe(404);
});
