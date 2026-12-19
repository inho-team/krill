import { callOrcaRaw, type OrcaConnection } from '../src/index.js'

/** 관찰용: 실패 응답이면 메서드와 오류를 담아 던진다. */
export async function raw(conn: OrcaConnection, method: string, params?: unknown): Promise<unknown> {
  const r = await callOrcaRaw(conn, method, params, { timeoutMs: 60_000 })
  if (!r.ok) throw new Error(`${method}: ${r.error.code}: ${r.error.message}`)
  return r.result
}
