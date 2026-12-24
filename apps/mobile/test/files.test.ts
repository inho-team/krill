import { expect, test } from 'vitest'
import { files, type Fetch } from '../src/connection/api'
import { extOf, formatSize, kindOf, linesOf, pickLine, quoteFor, refOf, sortEntries } from '../src/state/files'
import { langOf, paint, paintAll } from '../src/state/highlight'

const e = (name: string, dir = false) => ({ name, dir, link: false })

test('폴더를 먼저, 이름은 수의 크기대로 놓고 git 폴더는 뺀다', () => {
  const list = [e('b10.ts'), e('b2.ts'), e('.git', true), e('src', true), e('A.md'), e('docs', true)]
  expect(sortEntries(list, '').map((x) => x.name)).toEqual(['docs', 'src', 'A.md', 'b2.ts', 'b10.ts'])
  expect(sortEntries([e('.git', true)], 'vendor').map((x) => x.name)).toEqual(['.git'])
})

test('확장자로 보이는 방식을 고른다', () => {
  expect(['a/b.PNG', 'x.pdf', 'clip.MOV', 'song.mp3', 'a.ts', '.env', 'Makefile'].map(kindOf)).toEqual([
    'image',
    'pdf',
    'video',
    'audio',
    'text',
    'text',
    'text',
  ])
  expect([extOf('.png'), extOf('a.b/c'), extOf('a.tar.GZ')]).toEqual(['', '', 'gz'])
})

test('크기를 줄여 적는다', () => {
  expect([0, 1023, 1024, 1536, 150 * 1024, 5 * 1024 ** 2, 3 * 1024 ** 3].map(formatSize)).toEqual([
    '0B',
    '1023B',
    '1.0KB',
    '1.5KB',
    '150KB',
    '5.0MB',
    '3.0GB',
  ])
})

test('줄을 눌러 고르고 넓히고 푼다', () => {
  expect(pickLine(undefined, 5)).toEqual({ from: 5, to: 5 })
  expect(pickLine({ from: 5, to: 5 }, 5)).toBeUndefined()
  expect(pickLine({ from: 5, to: 5 }, 2)).toEqual({ from: 2, to: 5 })
  expect(pickLine({ from: 2, to: 5 }, 9)).toEqual({ from: 2, to: 9 })
  expect(pickLine({ from: 2, to: 9 }, 1)).toEqual({ from: 1, to: 9 })
  // 고른 범위 안을 누르면 그 줄부터 다시 고른다.
  expect(pickLine({ from: 2, to: 9 }, 4)).toEqual({ from: 4, to: 4 })
})

test('대화에 붙일 글에는 자리와 고른 줄이 있다', () => {
  expect(quoteFor('src/a b.ts')).toBe('`src/a b.ts`')
  expect([refOf('a.ts', { from: 3, to: 3 }), refOf('a.ts', { from: 3, to: 7 })]).toEqual(['a.ts:3', 'a.ts:3-7'])
  const text = ['one', 'two', 'three']
  expect(quoteFor('a.ts', { picked: { from: 2, to: 3 }, text })).toBe('`a.ts:2-3`\n```ts\ntwo\nthree\n```')
  expect(quoteFor('a.md', { picked: { from: 1, to: 1 }, text: ['```sh'] })).toBe('`a.md:1`\n````md\n```sh\n````')
})

test('읽은 쪽을 줄로 나눈다', () => {
  expect(linesOf('a\r\nb\n\nc\n')).toEqual(['a', 'b', '', 'c'])
  expect(linesOf('a\nb')).toEqual(['a', 'b'])
  expect(linesOf('')).toEqual([])
})

const tones = (line: string, lang: string) =>
  paint(line, lang, undefined).spans.map((s) => (s.tone ? `${s.tone}:${s.text}` : s.text))

test('코드에 색을 입힌다', () => {
  expect(langOf('src/a.tsx')).toBe('script')
  expect(langOf('Dockerfile')).toBe('shell')
  expect(langOf('notes.txt')).toBeUndefined()
  expect(tones('const n = call(42, "a\\"b") // 끝', 'script')).toEqual([
    'keyword:const',
    ' n = ',
    'call:call',
    '(',
    'number:42',
    ', ',
    'string:"a\\"b"',
    ') ',
    'comment:// 끝',
  ])
  expect(tones('SELECT id FROM t -- x', 'sql')).toEqual([
    'keyword:SELECT',
    ' id ',
    'keyword:FROM',
    ' t ',
    'comment:-- x',
  ])
  // 이름 안의 숫자와 예약어는 따로 칠하지 않는다.
  expect(tones('for2 = x1', 'python')).toEqual(['for2 = x1'])
  expect(tones('{"a": true}', 'data')).toEqual(['{', 'string:"a"', ': ', 'keyword:true', '}'])
})

test('여러 줄에 걸친 주석과 문자열을 이어 칠한다', () => {
  const { painted, carry } = paintAll(['a /* one', 'two', 'three */ b', 'x = `t', 'u` + 1'], 'script', undefined)
  expect(painted.map((l) => l.map((s) => s.tone ?? '-').join(' '))).toEqual([
    '- comment',
    'comment',
    'comment -',
    '- string',
    'string - number',
  ])
  expect(carry).toBeUndefined()
  // 쪽이 주석 안에서 끝나면 다음 쪽이 이어 받는다.
  const first = paintAll(['"""doc'], 'python', undefined)
  expect(first.carry).toEqual({ end: '"""', tone: 'string' })
  expect(paintAll(['still', 'end""" x'], 'python', first.carry).painted[1]).toEqual([
    { text: 'end"""', tone: 'string' },
    { text: ' x' },
  ])
})

const creds = { origin: 'http://mac:47843', token: 'T', deviceName: 'phone' }
const at = { hostId: 'h 1', worktreeId: 'repo::/p/한글 wt' }

test('파일 요청은 경로를 주소에 맞게 적고 토큰을 머리말에 싣는다', async () => {
  const seen: [string, RequestInit][] = []
  const doFetch = (async (url: string, init: RequestInit) => {
    seen.push([url, init])
    return Response.json(url.includes('/text?') ? { content: 'a\n', size: 2 } : [])
  }) as Fetch
  const f = files(doFetch, creds, at)
  await f.list('src/한글 #1')
  expect(seen[0]![0]).toBe(
    'http://mac:47843/api/v1/hosts/h%201/files/list?worktree=repo%3A%3A%2Fp%2F%ED%95%9C%EA%B8%80%20wt&path=src%2F%ED%95%9C%EA%B8%80%20%231',
  )
  expect((seen[0]![1].headers as Record<string, string>).authorization).toBe('Bearer T')
  expect(await f.text('a.txt', 262144)).toEqual({ content: 'a\n', size: 2 })
  expect(seen[1]![0]).toContain('/files/text?worktree=')
  expect(seen[1]![0]).toContain('&path=a.txt&offset=262144')
  const raw = f.raw('media/shot 1.png')
  expect(raw.uri).not.toContain('T')
  expect(raw).toMatchObject({ headers: { authorization: 'Bearer T' } })
  expect(raw.uri.endsWith('&path=media%2Fshot%201.png')).toBe(true)
})

test('약속과 다른 답과 거절을 구분한다', async () => {
  const answer = (body: unknown, status = 200) => (async () => Response.json(body, { status })) as unknown as Fetch
  await expect(files(answer({ nope: 1 }), creds, at).list('')).rejects.toMatchObject({ reason: 'refused' })
  const missing = files(answer({ code: 'not_found', message: '그 파일이 없다.' }, 404), creds, at)
  await expect(missing.text('x', 0)).rejects.toMatchObject({ reason: 'refused', detail: '그 파일이 없다.' })
  const gone = files(answer({ code: 'unauthorized', message: '' }, 401), creds, at)
  await expect(gone.list('')).rejects.toMatchObject({ reason: 'revoked' })
})

test('내려받기 전에 구간 요청으로 크기를 안다', async () => {
  const sized = (status: number, range: string) =>
    (async (_url: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>).range).toBe('bytes=0-0')
      return new Response(status === 206 ? 'x' : null, { status, headers: { 'content-range': range } })
    }) as Fetch
  expect(await files(sized(206, 'bytes 0-0/3858894'), creds, at).size('big.log')).toBe(3858894)
  expect(await files(sized(416, 'bytes */0'), creds, at).size('empty.txt')).toBe(0)
  await expect(files(sized(206, ''), creds, at).size('x')).rejects.toMatchObject({ reason: 'refused' })
})
