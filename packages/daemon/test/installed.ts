import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { writeCurrent } from '../src/install/current.js'
import type { FromDaemon, Session } from '../src/protocol.js'
import { Screen } from '../src/screen.js'
import { cleanup, conptyDllPath, hostBinary, plainText, root as packageRoot, testDir, waitFor } from './helpers.js'

type OnFinished = (fn: () => Promise<void> | void) => void

/** global-setup이 만든 실제 데몬 묶음. */
export const daemonFile = () => readFileSync(join(packageRoot, 'out/app/daemon.mjs'))

/** 설치한 것처럼 폴더를 두고, 실제 launcher와 데몬을 별도 프로세스로 켠다. */
export function installed(onFinished: OnFinished, app = 'a') {
  const base = testDir()
  const root = join(base, 'daemon')
  const dataDir = join(base, 'daemon-data')
  onFinished(() => cleanup(dataDir).then(() => cleanup(base)))
  mkdirSync(join(root, 'app', app), { recursive: true })
  writeFileSync(join(root, 'app', app, 'daemon.mjs'), daemonFile())
  writeCurrent(root, { runtime: 'r', app })

  const launch = () => {
    const args = ['--port', '0', '--no-tailscale', '--binary', hostBinary]
    if (conptyDllPath) args.push('--conpty', conptyDllPath)
    const child = spawn(process.execPath, [join(packageRoot, 'out/app/launcher.mjs'), root, ...args], {
      stdio: ['ignore', 'ignore', 'inherit'],
      windowsHide: true,
    })
    const exited = new Promise<void>((r) => child.once('close', () => r()))
    const kill = async () => {
      child.kill('SIGKILL')
      await exited
    }
    onFinished(kill)
    return kill
  }
  /** n번째로 켜진 데몬의 포트. 시험에서는 켤 때마다 다르다. */
  const port = (n: number) =>
    waitFor(() => {
      const ports = [...readFileSync(join(root, 'daemon.log'), 'utf8').matchAll(/127\.0\.0\.1:(\d+)/g)]
      if (!ports[n - 1]) throw new Error(`아직 ${n}번째로 켜지지 않았다`)
      return Number(ports[n - 1]![1])
    })
  const token = once(() => newToken(dataDir))
  const connect = (p: number) => connectTo(onFinished, dataDir, p, token())
  return { root, dataDir, launch, port, claim: token, connect }
}

const once = <T>(make: () => T) => {
  let made: T | undefined
  return () => (made ??= make())
}

function newToken(dataDir: string): string {
  const clients = new Clients(dataDir)
  return clients.claim(clients.createCode())!.token
}

/** Pitter 서버처럼 붙는다. */
export async function connectTo(onFinished: OnFinished, dataDir: string, port: number, token = newToken(dataDir)) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`, { headers: { authorization: `Bearer ${token}` } })
  onFinished(() => ws.terminate())
  const got: FromDaemon[] = []
  const screens = new Map<string, Screen>()
  ws.on('error', () => undefined)
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as FromDaemon
    if (m.type !== 'data') got.push(m)
    if (m.type === 'snapshot') screens.set(m.id, Screen.from({ checkpoint: m, records: [] }, m))
    if (m.type === 'data') screens.get(m.id)?.write(Buffer.from(m.data))
  })
  const find = <T extends FromDaemon['type']>(type: T) =>
    waitFor(() => {
      const m = got.find((x): x is Extract<FromDaemon, { type: T }> => x.type === type)
      if (!m) throw new Error(`${type}을 받지 못했다`)
      return m
    })
  return {
    ws,
    hello: await find('hello'),
    send: (m: object) => ws.send(JSON.stringify(m)),
    create: async (): Promise<Session> => {
      ws.send(JSON.stringify({ type: 'create', reqId: 'c', cwd: dataDir, cols: 80, rows: 24 }))
      const { session, message } = await find('reply')
      if (!session) throw new Error(message)
      return session
    },
    text: async (id: string) => {
      const screen = screens.get(id)
      return screen ? plainText(await screen.snapshot()) : ''
    },
  }
}
