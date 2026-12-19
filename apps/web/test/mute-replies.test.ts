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
  '커서 위치': '\x1b[6n',
  '확장 커서 위치': '\x1b[?6n',
  DA1: '\x1b[c',
  DA2: '\x1b[>c',
  DECRQM: '\x1b[20$p',
  '사설 DECRQM': '\x1b[?2026$p',
  DECRQSS: '\x1bP$qm\x1b\\',
}

test.each(Object.entries(QUERIES))('서버가 답하면 %s 질의에 답하지 않고, 아니면 지금처럼 답한다', async (_name, q) => {
  expect(await replies(true, q)).toEqual([])
  expect(await replies(false, q)).toHaveLength(1)
})

test.each(['4;1', '10', '11', '12'])('OSC %s의 색 질의는 삼키고 설정은 통과시킨다', async (code) => {
  const term = new Terminal({ allowProposedApi: true })
  const passed: string[] = []
  // 나중에 건 처리기가 먼저 불린다. 통과한 것만 여기까지 온다.
  term.parser.registerOscHandler(Number(code.split(';')[0]), (d) => (passed.push(d), true))
  muteReplies(term, () => true)
  await new Promise<void>((r) => term.write(`\x1b]${code};?\x07\x1b]${code};#112233\x07`, r))
  expect(passed).toHaveLength(1)
  expect(passed[0]).toContain('#112233')
})

test('사용자가 넣은 입력은 막지 않는다', async () => {
  const term = new Terminal({ allowProposedApi: true })
  muteReplies(term, () => true)
  const got: string[] = []
  term.onData((d) => got.push(d))
  term.input('\x1b[A가')
  expect(got).toEqual(['\x1b[A가'])
})
