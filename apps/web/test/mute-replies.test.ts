import { Terminal } from '@xterm/headless'
import { expect, test } from 'vitest'
import { muteReplies } from '../src/terminal/mute-replies.js'

async function replies(answered: boolean, text: string): Promise<string[]> {
  const term = new Terminal({ allowProposedApi: true })
  muteReplies(term, () => answered)
  const got: string[] = []
  term.onData((d) => got.push(d))
  await new Promise<void>((r) => term.write(text, r))
  return got
}

const QUERIES = {
  DSR: '\x1b[5n',
  'cursor position': '\x1b[6n',
  'extended cursor position': '\x1b[?6n',
  DA1: '\x1b[c',
  DA2: '\x1b[>c',
  DECRQM: '\x1b[20$p',
  'private DECRQM': '\x1b[?2026$p',
  DECRQSS: '\x1bP$qm\x1b\\',
}

test.each(Object.entries(QUERIES))(
  'when the server answers, does not answer the %s query; otherwise answers as before',
  async (_name, q) => {
    expect(await replies(true, q)).toEqual([])
    expect(await replies(false, q)).toHaveLength(1)
  },
)

test.each(['4;1', '10', '11', '12'])('swallows color queries of OSC %s and lets settings through', async (code) => {
  const term = new Terminal({ allowProposedApi: true })
  const passed: string[] = []
  // The handler added later is called first. Only what passed gets here.
  term.parser.registerOscHandler(Number(code.split(';')[0]), (d) => (passed.push(d), true))
  muteReplies(term, () => true)
  await new Promise<void>((r) => term.write(`\x1b]${code};?\x07\x1b]${code};#112233\x07`, r))
  expect(passed).toHaveLength(1)
  expect(passed[0]).toContain('#112233')
})

test('does not block input from the user', async () => {
  const term = new Terminal({ allowProposedApi: true })
  muteReplies(term, () => true)
  const got: string[] = []
  term.onData((d) => got.push(d))
  term.input('\x1b[A가')
  expect(got).toEqual(['\x1b[A가'])
})
