import { callOrcaRaw, type OrcaConnection } from '../src/index.js'

/** For observation: throws with the method and the error if the response failed. */
export async function raw(conn: OrcaConnection, method: string, params?: unknown): Promise<unknown> {
  const r = await callOrcaRaw(conn, method, params, { timeoutMs: 60_000 })
  if (!r.ok) throw new Error(`${method}: ${r.error.code}: ${r.error.message}`)
  return r.result
}
