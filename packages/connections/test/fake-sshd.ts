// An SSH server started inside tests. It echoes the received text instead of running a real shell.
import net from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import ssh2 from 'ssh2'
import type { Connection, ServerChannel } from 'ssh2'
import { hostKeyOf } from '../src/host-key.js'
import { serveSftp, type FakeSftp } from './fake-sftp.js'

const { Server, utils } = ssh2

export type KeyPair = { private: string; public: string }
export const newKey = (passphrase?: string): KeyPair =>
  utils.generateKeyPairSync('ed25519', passphrase ? { passphrase, cipher: 'aes256-ctr', rounds: 16 } : {})

export type FakeSshdOptions = {
  port?: number
  hostKey?: KeyPair
  password?: string
  /** The public key to accept. */
  keys?: KeyPair[]
  /** Accepts if a prompt gets this answer. */
  code?: string
  /** A shell to use instead of the echo shell. Returns what to call when the size changes. */
  shell?: (stream: ServerChannel, size: { cols: number; rows: number }) => (cols: number, rows: number) => void
  /** Shows files. Refuses SFTP if missing. */
  sftp?: FakeSftp
  /** The authentication methods the server announces. All three by default. */
  methods?: ('password' | 'publickey' | 'keyboard-interactive')[]
}

export type FakeSshd = {
  port: number
  hostKey: ReturnType<typeof hostKeyOf>
  /** What the server saw. Lines like `auth password`, `pty 80x24 xterm-256color`, `resize 100x30`. */
  events: string[]
  /** Sends text to the open shells. */
  say(data: string | Buffer): void
  /** Drops all current connections. */
  drop(): void
  stop(): Promise<void>
}

export async function startFakeSshd(opts: FakeSshdOptions = {}): Promise<FakeSshd> {
  const hostKey = opts.hostKey ?? newKey()
  const methods = opts.methods ?? ['password', 'publickey', 'keyboard-interactive']
  const allowed = (opts.keys ?? []).map((k) => {
    const parsed = utils.parseKey(k.public)
    if (parsed instanceof Error) throw parsed
    return parsed
  })
  const events: string[] = []
  const sockets = new Set<Socket>()
  const shells = new Set<ServerChannel>()

  const server = new Server({ hostKeys: [hostKey.private] }, (client: Connection) => {
    client.on('authentication', (ctx) => {
      if (ctx.method !== 'none') events.push(`auth ${ctx.method}`)
      if (!methods.includes(ctx.method as (typeof methods)[number])) return ctx.reject(methods)
      if (ctx.method === 'password')
        return opts.password !== undefined && ctx.password === opts.password ? ctx.accept() : ctx.reject(methods)
      if (ctx.method === 'publickey') {
        const hit = allowed.find((k) => ctx.key.algo === k.type && ctx.key.data.equals(k.getPublicSSH()))
        if (!hit) return ctx.reject(methods)
        if (ctx.signature && ctx.blob && hit.verify(ctx.blob, ctx.signature, ctx.hashAlgo) !== true)
          return ctx.reject(methods)
        return ctx.accept()
      }
      if (ctx.method === 'keyboard-interactive')
        return ctx.prompt([{ prompt: 'Password: ', echo: false }], (answers) =>
          answers[0] !== undefined && (answers[0] === opts.code || answers[0] === opts.password)
            ? ctx.accept()
            : ctx.reject(methods),
        )
      ctx.reject(methods)
    })
    client.on('ready', () => {
      // A path through this server to another server.
      client.on('tcpip', (accept, _reject, info) => {
        events.push(`tunnel ${info.destIP}:${info.destPort}`)
        const channel = accept()
        const out = net.connect(info.destPort, info.destIP)
        channel.pipe(out).pipe(channel)
        out.on('error', () => channel.close())
        channel.on('error', () => out.destroy())
        channel.on('close', () => out.destroy())
      })
      client.on('session', (accept) => {
        const session = accept()
        if (opts.sftp) serveSftp(session, opts.sftp)
        let size = '?'
        let shell: ServerChannel | undefined
        let grid = { cols: 80, rows: 24 }
        let resized: ((cols: number, rows: number) => void) | undefined
        session.on('pty', (ok, _no, info) => {
          size = `${info.cols}x${info.rows}`
          grid = { cols: info.cols, rows: info.rows }
          events.push(`pty ${size} ${info.term}`)
          ok?.()
        })
        session.on('window-change', (ok, _no, info) => {
          events.push(`resize ${info.cols}x${info.rows}`)
          if (resized) resized(info.cols, info.rows)
          else shell?.write(`size ${info.cols}x${info.rows}\r\n`)
          ok?.()
        })
        session.on('shell', (ok) => {
          const stream = ok()
          shell = stream
          shells.add(stream)
          stream.on('close', () => shells.delete(stream))
          if (opts.shell) return void (resized = opts.shell(stream, grid))
          stream.write(`ready ${size}\r\n`)
          stream.on('data', (d: Buffer) => {
            const text = String(d)
            const exit = /^exit (\d+)\r$/.exec(text)
            if (!exit) return void stream.write(`echo:${text}`)
            stream.exit(Number(exit[1]))
            stream.end()
          })
        })
      })
    })
    client.on('error', () => {})
  })
  // Dropping connections requires holding the sockets, so accept them here and hand them to the SSH server.
  const listener = net.createServer((socket: Socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    server.injectSocket(socket)
  })
  await new Promise<void>((resolve, reject) => {
    listener.once('error', reject)
    listener.listen(opts.port ?? 0, '127.0.0.1', resolve)
  })

  const parsedHost = utils.parseKey(hostKey.public)
  if (parsedHost instanceof Error) throw parsedHost
  return {
    port: (listener.address() as AddressInfo).port,
    hostKey: hostKeyOf(parsedHost.getPublicSSH()),
    events,
    say: (data) => {
      for (const s of shells) s.write(data)
    },
    drop: () => {
      for (const s of sockets) s.destroy()
    },
    stop: () =>
      new Promise((resolve) => {
        for (const s of sockets) s.destroy()
        listener.close(() => resolve())
      }),
  }
}
