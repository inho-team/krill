import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

type RuntimeMetadata = {
  runtimeId: string
  transports: { kind: string; endpoint: string }[]
  authToken: string
}

function orcaUserDataPath(): string {
  return process.env.ORCA_USER_DATA_PATH ?? join(homedir(), 'Library', 'Application Support', 'orca')
}

/** orca CLI처럼 orca-runtime.json의 unix 소켓과 공유 토큰으로 요청 하나를 보낸다(맥북 전용). */
export async function callLocalSocket(
  method: string,
  params: unknown,
  timeoutMs = 10_000
): Promise<{ ok: boolean; result?: unknown; error?: { code: string; message: string } }> {
  const metadata = JSON.parse(
    readFileSync(join(orcaUserDataPath(), 'orca-runtime.json'), 'utf8')
  ) as RuntimeMetadata
  const transport = metadata.transports.find((t) => t.kind === 'unix')
  if (!transport) throw new Error('orca-runtime.json에 unix 전송이 없다.')
  return await new Promise((resolve, reject) => {
    const socket = createConnection(transport.endpoint)
    const id = randomUUID()
    let buffer = ''
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error(`${method}: 로컬 소켓 응답 시간 초과`))
    }, timeoutMs)
    socket.setEncoding('utf8')
    socket.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    socket.on('close', () => {
      clearTimeout(timer)
      reject(new Error(`${method}: 로컬 소켓이 응답 없이 닫혔다`))
    })
    socket.on('data', (chunk: string) => {
      buffer += chunk
      let newline: number
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        const frame = JSON.parse(line) as { id?: string; _keepalive?: boolean; ok: boolean }
        if (frame._keepalive || frame.id !== id) continue
        clearTimeout(timer)
        socket.removeAllListeners('close')
        socket.end()
        resolve(frame as never)
        return
      }
    })
    socket.write(`${JSON.stringify({ id, authToken: metadata.authToken, method, params })}\n`)
  })
}
