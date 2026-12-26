import { expect, test } from 'vitest'
import { files, type Fetch } from '../src/connection/api'
import { extOf, formatSize, kindOf, linesOf, pickLine, quoteFor, refOf, sortEntries } from '../src/state/files'
import { langOf, paint, paintAll } from '../src/state/highlight'

const e = (name: string, dir = false) => ({ name, dir, link: false })

test('folders come first, names sort by number value, and the git folder is left out', () => {
  const list = [e('b10.ts'), e('b2.ts'), e('.git', true), e('src', true), e('A.md'), e('docs', true)]
  expect(sortEntries(list, '').map((x) => x.name)).toEqual(['docs', 'src', 'A.md', 'b2.ts', 'b10.ts'])
  expect(sortEntries([e('.git', true)], 'vendor').map((x) => x.name)).toEqual(['.git'])
})

test('picks how to show a file by its extension', () => {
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

test('writes sizes in short form', () => {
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

test('tapping lines selects, extends and clears', () => {
  expect(pickLine(undefined, 5)).toEqual({ from: 5, to: 5 })
  expect(pickLine({ from: 5, to: 5 }, 5)).toBeUndefined()
  expect(pickLine({ from: 5, to: 5 }, 2)).toEqual({ from: 2, to: 5 })
  expect(pickLine({ from: 2, to: 5 }, 9)).toEqual({ from: 2, to: 9 })
  expect(pickLine({ from: 2, to: 9 }, 1)).toEqual({ from: 1, to: 9 })
  // Tapping inside the selected range starts the selection again from that line.
  expect(pickLine({ from: 2, to: 9 }, 4)).toEqual({ from: 4, to: 4 })
})

test('text to attach to a chat has the location and the selected lines', () => {
  expect(quoteFor('src/a b.ts')).toBe('`src/a b.ts`')
  expect([refOf('a.ts', { from: 3, to: 3 }), refOf('a.ts', { from: 3, to: 7 })]).toEqual(['a.ts:3', 'a.ts:3-7'])
  const text = ['one', 'two', 'three']
  expect(quoteFor('a.ts', { picked: { from: 2, to: 3 }, text })).toBe('`a.ts:2-3`\n```ts\ntwo\nthree\n```')
  expect(quoteFor('a.md', { picked: { from: 1, to: 1 }, text: ['```sh'] })).toBe('`a.md:1`\n````md\n```sh\n````')
})

test('splits a page into lines', () => {
  expect(linesOf('a\r\nb\n\nc\n')).toEqual(['a', 'b', '', 'c'])
  expect(linesOf('a\nb')).toEqual(['a', 'b'])
  expect(linesOf('')).toEqual([])
})

const tones = (line: string, lang: string) =>
  paint(line, lang, undefined).spans.map((s) => (s.tone ? `${s.tone}:${s.text}` : s.text))

test('colors code', () => {
  expect(langOf('src/a.tsx')).toBe('script')
  expect(langOf('Dockerfile')).toBe('shell')
  expect(langOf('notes.txt')).toBeUndefined()
  expect(tones('const n = call(42, "a\\"b") // end', 'script')).toEqual([
    'keyword:const',
    ' n = ',
    'call:call',
    '(',
    'number:42',
    ', ',
    'string:"a\\"b"',
    ') ',
    'comment:// end',
  ])
  expect(tones('SELECT id FROM t -- x', 'sql')).toEqual([
    'keyword:SELECT',
    ' id ',
    'keyword:FROM',
    ' t ',
    'comment:-- x',
  ])
  // Digits and reserved words inside a name are not colored separately.
  expect(tones('for2 = x1', 'python')).toEqual(['for2 = x1'])
  expect(tones('{"a": true}', 'data')).toEqual(['{', 'string:"a"', ': ', 'keyword:true', '}'])
})

test('carries comments and strings over several lines', () => {
  const { painted, carry } = paintAll(['a /* one', 'two', 'three */ b', 'x = `t', 'u` + 1'], 'script', undefined)
  expect(painted.map((l) => l.map((s) => s.tone ?? '-').join(' '))).toEqual([
    '- comment',
    'comment',
    'comment -',
    '- string',
    'string - number',
  ])
  expect(carry).toBeUndefined()
  // If a page ends inside a comment, the next page picks it up.
  const first = paintAll(['"""doc'], 'python', undefined)
  expect(first.carry).toEqual({ end: '"""', tone: 'string' })
  expect(paintAll(['still', 'end""" x'], 'python', first.carry).painted[1]).toEqual([
    { text: 'end"""', tone: 'string' },
    { text: ' x' },
  ])
})

const creds = { origin: 'http://mac:47843', token: 'T', deviceName: 'phone' }
const at = { hostId: 'h 1', worktreeId: 'repo::/p/한글 wt' }

test('a file request writes the path to fit the address and puts the token in a header', async () => {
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

test('tells an unexpected reply from a refusal', async () => {
  const answer = (body: unknown, status = 200) => (async () => Response.json(body, { status })) as unknown as Fetch
  await expect(files(answer({ nope: 1 }), creds, at).list('')).rejects.toMatchObject({ reason: 'refused' })
  const missing = files(answer({ code: 'not_found', message: 'That file does not exist.' }, 404), creds, at)
  await expect(missing.text('x', 0)).rejects.toMatchObject({ reason: 'refused', detail: 'That file does not exist.' })
  const gone = files(answer({ code: 'unauthorized', message: '' }, 401), creds, at)
  await expect(gone.list('')).rejects.toMatchObject({ reason: 'revoked' })
})

test('learns the size with a range request before downloading', async () => {
  const sized = (status: number, range: string) =>
    (async (_url: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>).range).toBe('bytes=0-0')
      return new Response(status === 206 ? 'x' : null, { status, headers: { 'content-range': range } })
    }) as Fetch
  expect(await files(sized(206, 'bytes 0-0/3858894'), creds, at).size('big.log')).toBe(3858894)
  expect(await files(sized(416, 'bytes */0'), creds, at).size('empty.txt')).toBe(0)
  await expect(files(sized(206, ''), creds, at).size('x')).rejects.toMatchObject({ reason: 'refused' })
})
