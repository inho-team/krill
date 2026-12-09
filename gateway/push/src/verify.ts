const encode = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeB64url(value: string, size: number): Uint8Array<ArrayBuffer> | null {
  if (value.length !== Math.ceil(size * 4 / 3) || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const bytes = Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  return bytes.length === size && b64url(bytes) === value ? bytes : null;
}

export async function verify(headers: Headers, body: Uint8Array<ArrayBuffer>, now: number) {
  const key = headers.get("X-Krill-Key") ?? "";
  const time = headers.get("X-Krill-Time") ?? "";
  const nonce = headers.get("X-Krill-Nonce") ?? "";
  const signature = decodeB64url(headers.get("X-Krill-Signature") ?? "", 64);
  const rawKey = decodeB64url(key, 32);
  if (!/^[0-9]{1,15}$/.test(time) || Math.abs(now - Number(time)) > 300 ||
      !decodeB64url(nonce, 16) || !rawKey || !signature) return null;

  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const message = encode.encode(`krill-push-v1\n${time}\n${nonce}\n${hex}`);
  try {
    const publicKey = await crypto.subtle.importKey("raw", rawKey, "Ed25519", false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", publicKey, signature, message) ? { key, nonce } : null;
  } catch {
    return null;
  }
}

export async function recordNonce(db: D1Database, nonce: string, now: number): Promise<boolean> {
  const [, insertion] = await db.batch([
    db.prepare("DELETE FROM nonces WHERE seen_at < ?").bind(now - 600),
    db.prepare("INSERT INTO nonces (nonce, seen_at) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(nonce, now),
  ]);
  return insertion.meta.changes === 1;
}
