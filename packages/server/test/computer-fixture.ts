import { OrcaRpcError, type ComputerTarget, type OrcaApp, type OrcaComputerState } from '@pitter/orca-client'
import type { ComputerAction } from '@pitter/protocol'
import { vi } from 'vitest'
import type { CliCaller } from '../src/callers/cli-caller.js'
import { ComputerControl } from '../src/computer/computer-control.js'
import { ComputerLinks } from '../src/computer/computer-links.js'
import type { OrcaDeps } from '../src/orca/orca-deps.js'
import { cleanup, rig } from './cli-fixture.js'

export const app = (id: string, pid: number, name = id.split('.').at(-1)!): OrcaApp => ({ id, pid, name })
export const TREE = '0 window Table\n\t1 button Save\n\t2 text area secret text'

/** Two Macs and fake apps that can be controlled. Chats s1 and s2 are on mac, s3 is on mini. */
export async function control(over: { platform?: string } = {}) {
  const world = {
    apps: [app('com.apple.Numbers', 10), app('com.apple.mail', 11), app('com.apple.Terminal', 12)],
    /** The app that appears in the response. Without it, it is looked up by pid. */
    answers: undefined as OrcaApp | undefined,
    tree: TREE,
    window: 1,
    sent: [] as { host: string; target: ComputerTarget; action: ComputerAction }[],
    reads: [] as ComputerTarget[],
    launched: [] as string[],
    launch: undefined as OrcaApp | undefined,
    /** What happens just before sending. */
    before: undefined as (() => Promise<void>) | undefined,
    act: undefined as (() => Promise<object | void>) | undefined,
    read: undefined as (() => Promise<void>) | undefined,
    chats: new Set(['mac/s1', 'mac/s2', 'mini/s3']),
    told: [] as { to: string; text: string }[],
  }
  const byPid = (t: string) => world.answers ?? world.apps.find((a) => `pid:${a.pid}` === t)!
  const state = (t: string): OrcaComputerState => ({
    app: byPid(t),
    window: { id: world.window, title: 'secret title', width: 800, height: 600 },
    treeText: world.tree,
    disabled: [],
    partial: false,
    shot: null,
  })
  const nameOf = (conn: unknown) => ((conn as { endpoint: string }).endpoint.endsWith('0') ? 'mac' : 'mini')
  const t = await rig([{ name: 'mac', local: true }, { name: 'mini' }], undefined, {
    pairFromCode: async (code) =>
      ({
        connection: { endpoint: `ws://x/${code.at(-1)}`, hostPublicKeyB64: `k${code.at(-1)}`, pairedDeviceId: 'd' },
        status: {},
      }) as never,
    localControlPairing: async () => ({ code: 'orca://pair?0', deviceId: 'd' }),
    computer: {
      info: async () => ({ platform: over.platform ?? 'darwin', missing: [], locked: false }),
      apps: async () => world.apps,
      tellsDisabled: async () => true,
      windows: async (_c: unknown, a: string) => ({
        app: byPid(a),
        windows: [{ id: 1, title: 'secret title', width: 800, height: 600, main: true, minimized: false }],
      }),
      read: async (_c: unknown, target: ComputerTarget) => {
        world.reads.push(target)
        await world.read?.()
        return state(target.app)
      },
      act: async (c: unknown, target: ComputerTarget, action: ComputerAction, ready: () => void) => {
        await world.before?.()
        ready()
        world.sent.push({ host: nameOf(c), target, action })
        const more = await world.act?.()
        return { state: state(target.app), verified: true, front: target.front === true, ...more }
      },
      launch: async (_c: unknown, a: string) => {
        world.launched.push(a)
        const made = world.launch ?? app(a, 50)
        world.apps = [...world.apps, made]
        return { app: made, launched: true, front: false }
      },
    } as OrcaDeps['computer'],
  })
  const [mac, mini] = t.ids as [string, string]
  const hostName = (id: string) => (id === mac ? 'mac' : 'mini')
  const links = new ComputerLinks(t.store, t.hosts, t.deps, (l) => t.logs.push(l))
  await links.enable(mac)
  await links.enable(mini, 'orca://pair?1')
  const make = () => {
    const c = new ComputerControl({
      links,
      lookup: t.lookup,
      computer: t.deps.computer,
      root: async (_h, me) => {
        if (me === 'nobody') throw new OrcaRpcError('agent.show', 'agent_unknown', 'x')
        return me.replace(/-cleared$/, '')
      },
      chats: {
        has: (h, s) => world.chats.has(`${hostName(h)}/${s}`),
        ready: () => true,
      },
      tell: async (chat, text) => void world.told.push({ to: `${hostName(chat.hostId)}/${chat.sessionId}`, text }),
      log: (l) => t.logs.push(l),
      pollMs: 5,
    })
    cleanup.push(() => c.close())
    return c
  }
  const me = t.lookup.local()
  const signal = new AbortController().signal
  const c = make()
  const on = (appName: string, who = 's1') => ({ me: who, app: appName })
  const use = (appName = 'Numbers', who = 's1', by: CliCaller = me) =>
    c.use({ ...on(appName, who), reason: 'tidy the table', timeoutMs: 30_000 }, by, signal)
  /** Until a card to answer appears on the screen. */
  const card = () =>
    vi.waitFor(() => {
      const a = c.snapshot().asks.at(-1)
      if (!a) throw new Error('no card')
      return a
    })
  const allowed = async (appName = 'Numbers', who = 's1', by: CliCaller = me) => {
    const going = use(appName, who, by)
    going.catch(() => undefined)
    c.answer((await card()).id, true)
    return await going
  }
  return { ...t, world, links, c, make, me, mac, mini, signal, on, use, card, allowed }
}
