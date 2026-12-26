import { readFileSync } from 'node:fs'
import { createConnection, type Socket } from 'node:net'
import { join } from 'node:path'
import { encodeDeviceFrame } from '@pitter/protocol'
import { screenEndpoint, type ScreenLauncher } from '../src/screen-module/hub.js'
import { encodeWire, WireReader } from '../src/screen-module/wire.js'

export type Hello = { screen: boolean; input: boolean; width: number; height: number }
const GRANTED: Hello = { screen: true, input: true, width: 1920, height: 1080 }

/** Connects to the socket in place of `krill Screen`, collects the JSON it receives and sends the frames it is told to. */
export class FakeHelper {
  readonly got: { type: string; [key: string]: unknown }[] = []
  closed = false

  private constructor(private readonly socket: Socket) {
    const reader = new WireReader()
    socket.on('data', (chunk) => {
      for (const { body } of reader.push(chunk)) this.got.push(JSON.parse(body.toString('utf8')))
    })
    socket.on('error', () => undefined)
    socket.on('close', () => (this.closed = true))
  }

  static async connect(dir: string): Promise<FakeHelper> {
    const socket = createConnection(screenEndpoint(dir))
    await new Promise<void>((ok, fail) => socket.once('connect', ok).once('error', fail))
    return new FakeHelper(socket)
  }

  raw(data: Buffer): void {
    this.socket.write(data)
  }
  json(value: object): void {
    this.raw(encodeWire(1, Buffer.from(JSON.stringify(value))))
  }
  hello(hello: Partial<Hello> = {}): void {
    this.json({ type: 'hello', v: 1, ...GRANTED, ...hello })
  }
  /** Sends one frame per kind. */
  frames(...kinds: (1 | 2 | 3 | 4)[]): void {
    for (const kind of kinds) this.raw(encodeWire(2, encodeDeviceFrame(kind, 1920, 1080, 0, Buffer.from([kind]))))
  }
  count(type: string): number {
    return this.got.filter((m) => m.type === type).length
  }
  quit(): void {
    this.socket.destroy()
  }
}

export const readToken = (dir: string) => readFileSync(join(dir, 'screen-token'), 'utf8')

/** A launcher that attaches a `FakeHelper` as soon as it is called. hello is read anew at each start. */
export class FakeLauncher implements ScreenLauncher {
  starts = 0
  stops = 0
  hello: Partial<Hello> = {}
  readonly helpers: FakeHelper[] = []

  /** If run is given, it runs instead of the default behavior (authenticate and send hello). */
  constructor(
    private readonly dir: string,
    private readonly run?: () => Promise<void>,
  ) {}

  get last(): FakeHelper {
    const helper = this.helpers.at(-1)
    if (!helper) throw new Error('No app has been started')
    return helper
  }
  async start(): Promise<void> {
    this.starts++
    await (this.run ? this.run() : this.launch())
  }
  async launch(): Promise<FakeHelper> {
    const helper = await FakeHelper.connect(this.dir)
    this.helpers.push(helper)
    helper.json({ type: 'auth', token: readToken(this.dir) })
    helper.hello(this.hello)
    return helper
  }
  async stop(): Promise<void> {
    this.stops++
  }
}
