import { expect, test } from 'vitest'
import {
  closeTerminalChecked,
  createTerminalAt,
  listTerminals,
  orcaFiles,
  orcaTerminalFiles,
  readTerminal,
  sendToTerminal,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('uploads a file attached to the terminal', { timeout: 120_000 }, async () => {
  const host = process.env.PITTER_CONFORMANCE_HOST
  if (!host) throw new Error('Specify the test device.')
  prepareDevHome()
  const conn = loadDevHost(host)
  const { id } = await prepareScratchWorktree(conn)
  try {
    // A size that splits into two chunks and can still be read at once (orca reads up to 512KB). If the chunks are joined in the wrong order, the text differs.
    const text = Array.from({ length: 36_000 }, (_, i) => `${i} 한글\n`).join('')
    const path = await orcaTerminalFiles.drop(conn, id, '메모 1.txt', Buffer.from(text))
    expect(path).toMatch(/^\.orca\/drops\/[\w-]{36}\/메모 1\.txt$/)
    const saved = await orcaFiles.read(conn, id, path)
    expect(Buffer.byteLength(text)).toBeGreaterThan(384 * 1024)
    expect(saved.content === text).toBe(true)
    await orcaTerminalFiles.drop(conn, id, 'b.txt', Buffer.from('b'))
    expect((await orcaFiles.read(conn, id, '.orca/drops/.gitignore')).content).toBe('*\n')

    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    const image = await orcaTerminalFiles.image(conn, 'shot 1.png', png)
    expect(image).toMatch(/shot 1\.png$/)
  } finally {
    await destroyScratchWorktrees(conn)
  }
})

test('opens in the wanted folder, renames, and detects a running program', { timeout: 120_000 }, async () => {
  const host = process.env.PITTER_CONFORMANCE_HOST
  if (!host) throw new Error('Specify the test device.')
  prepareDevHome()
  const conn = loadDevHost(host)
  const { id } = await prepareScratchWorktree(conn)
  let terminal: string | undefined
  try {
    await orcaTerminalFiles.drop(conn, id, 'a.txt', Buffer.from('a'))
    const root = id.slice(id.indexOf('::') + 2)
    const windows = /^[A-Za-z]:/.test(root)
    const cwd = windows ? `${root}\\.orca`.replaceAll('/', '\\') : `${root}/.orca`
    terminal = (await createTerminalAt(conn, id, cwd)).handle
    const lines = async () =>
      (await readTerminal(conn, { handle: terminal!, limit: 200, screen: false })).lines.join('')
    await wait(3000)
    await sendToTerminal(conn, terminal, { text: windows ? '(Get-Location).Path + "#"' : 'echo "$PWD#"', enter: true })
    await expect.poll(lines, { timeout: 20_000 }).toMatch(/\.orca#/)
    await expect.poll(() => orcaTerminalFiles.running(conn, terminal!), { timeout: 20_000 }).toEqual({ state: 'idle' })
    await sendToTerminal(conn, terminal, { text: windows ? 'ping -n 60 127.0.0.1' : 'sleep 60', enter: true })
    await expect
      .poll(async () => (await orcaTerminalFiles.running(conn, terminal!)).state, { timeout: 20_000 })
      .toBe('running')
    const title = async () => (await listTerminals(conn)).find((t) => t.handle === terminal)?.title
    await orcaTerminalFiles.rename(conn, terminal, ' build server ')
    await expect.poll(title, { timeout: 10_000 }).toBe('build server')
    await orcaTerminalFiles.rename(conn, terminal, '')
    await expect.poll(title, { timeout: 10_000 }).not.toBe('build server')
  } finally {
    if (terminal) await closeTerminalChecked(conn, terminal).catch(() => undefined)
    await destroyScratchWorktrees(conn)
  }
})
