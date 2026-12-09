import { b64url } from "./verify";

export type PushKind = "blocked" | "done" | "test";

interface AccessToken {
  value: string;
  expiresAt: number;
  credentials: string;
}

const tokenUrl = "https://oauth2.googleapis.com/token";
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
  const bearer = await accessToken(credentials, account.client_email, account.private_key);
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
    redirect: "manual",
    body: JSON.stringify({
      message: {
        token,
        android: { priority: "high" },
        data: { v: "1", kind, term, daemon: key.slice(0, 22) },
      },
    }),
  });
  if (response.status === 404) {
    const body = await response.json<{ error?: { details?: { errorCode?: string }[] } }>();
    if (body.error?.details?.some((detail) => detail.errorCode === "UNREGISTERED")) return "gone";
  } else {
    await response.body?.cancel();
  }
  return response.ok ? "accepted" : "failed";
}
