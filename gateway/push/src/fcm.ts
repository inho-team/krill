import { b64url } from "./verify";

export type PushKind = "blocked" | "decision" | "done" | "inbox" | "test";

interface AccessToken {
  value: string;
  expiresAt: number;
  credentials: string;
}

const tokenUrl = "https://oauth2.googleapis.com/token";
const invalidRegistrationCodes = new Map([[400, "INVALID_ARGUMENT"], [403, "SENDER_ID_MISMATCH"], [404, "UNREGISTERED"]]);
const encoder = new TextEncoder();
let cachedToken: AccessToken | undefined;

function encodeJson(value: object): string {
  return b64url(encoder.encode(JSON.stringify(value)));
}

async function accessToken(credentials: string, email: string, pem: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken?.credentials === credentials && now < cachedToken.expiresAt - 60) {
    return cachedToken.value;
  }

  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(atob(pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "")), (c) => c.charCodeAt(0)),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const jwt = [
    encodeJson({ alg: "RS256", typ: "JWT" }),
    encodeJson({
      iss: email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: tokenUrl,
      iat: now,
      exp: now + 3600,
    }),
  ].join(".");
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, encoder.encode(jwt));
  const response = await fetch(tokenUrl, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${jwt}.${b64url(new Uint8Array(signature))}`,
    }),
    redirect: "manual",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("OAuth token request failed");
  }
  const { access_token, expires_in } = await response.json<{ access_token?: unknown; expires_in?: unknown }>();
  if (typeof access_token !== "string" || !access_token ||
      typeof expires_in !== "number" || !Number.isFinite(expires_in) || expires_in <= 0) {
    throw new Error("Invalid OAuth token response");
  }
  cachedToken = { value: access_token, expiresAt: now + expires_in, credentials };
  return access_token;
}

export async function sendFcm(credentials: string, token: string, key: string, kind: PushKind, term: string) {
  const account: { client_email: string; private_key: string; project_id: string } = JSON.parse(credentials);
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`;
  const body = JSON.stringify({
    message: {
      token,
      android: { priority: "high" },
      data: { v: "1", kind, term, daemon: key.slice(0, 22) },
    },
  });
  const getBearer = () => accessToken(credentials, account.client_email, account.private_key);
  const post = (bearer: string) => fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
    redirect: "manual",
    body,
  });
  let bearer = await getBearer();
  let response = await post(bearer);
  if (response.status === 401) {
    discardToken(credentials, bearer);
    await response.body?.cancel();
    bearer = await getBearer();
    response = await post(bearer);
    if (response.status === 401) discardToken(credentials, bearer);
  }
  if (await invalidRegistration(response)) return "gone";
  return response.ok ? "accepted" : "failed";
}

function discardToken(credentials: string, bearer: string) {
  // Preserve a newer token cached by another request while this send was in flight.
  if (cachedToken?.credentials === credentials && cachedToken.value === bearer) cachedToken = undefined;
}

async function invalidRegistration(response: Response) {
  const code = invalidRegistrationCodes.get(response.status);
  if (!code) {
    await response.body?.cancel();
    return false;
  }
  const body = await response.json<{ error?: { details?: { "@type"?: string; errorCode?: string }[] } }>();
  return body.error?.details?.some((detail) =>
    detail["@type"] === "type.googleapis.com/google.firebase.fcm.v1.FcmError" && detail.errorCode === code) ?? false;
}
