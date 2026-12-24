import { afterAll, beforeAll, expect, test } from 'vitest'
import { closeTerminal, OrcaRpcError, orcaFiles, orcaGit, sendInput, type OrcaConnection } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { raw } from './raw.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// Git·Files 패널(B2)이 쓰는 orca RPC를 시험 워크트리에서 확인한다. 파일은 터미널 명령으로 만든다
// (orca의 files.write는 실행 호스트 id를 요구한다). 끝나면 터미널과 시험 워크트리를 지운다.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')

let conn: OrcaConnection
let worktreeId: string
const terminals: string[] = []
let win = false
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  worktreeId = (await prepareScratchWorktree(conn)).id
})

afterAll(async () => {
  for (const h of terminals) await closeTerminal(conn, h).catch(() => undefined)
  if (conn) await destroyScratchWorktrees(conn)
})

/** 시험 워크트리에 파일을 만든다. Windows는 PowerShell 명령을 쓴다. */
async function makeFiles(): Promise<void> {
  const created = (await raw(conn, 'terminal.create', { worktree: `id:${worktreeId}`, title: 'krill-git' })) as {
    terminal: { handle: string; hostPlatform?: string }
  }
  const { handle, hostPlatform } = created.terminal
  terminals.push(handle)
  win = hostPlatform === 'win32'
  await sleep(1500)
  const cmd = win
    ? 'New-Item -ItemType Directory -Force docs | Out-Null; Set-Content -NoNewline -Path \'docs/한글 #1.md\' -Value "a`n"; Set-Content -NoNewline -Path probe.txt -Value "hello`n"\r'
    : "mkdir -p docs && printf 'a\\n' > 'docs/한글 #1.md' && printf 'hello\\n' > probe.txt\r"
  await sendInput(conn, handle, cmd, { id: 'krill-conformance', type: 'desktop' })
  for (let i = 0; i < 40; i++) {
    const s = await orcaGit.status(conn, worktreeId)
    if (s.changes.length >= 2) return
    await sleep(500)
  }
  throw new Error('시험 파일이 생기지 않았다')
}

/** 버리기의 네 경우와 이름 바꾸기. 앞에서 커밋한 probe.txt를 쓰고, 남은 변경은 한글 이름 파일 하나로 되돌린다. */
async function discards(): Promise<void> {
  const mine = async () =>
    (await orcaGit.status(conn, worktreeId)).changes
      .filter((c) => !c.path.startsWith('docs/'))
      .map((c) => `${c.area}:${c.status}:${c.path}`)
      .sort()
  const until = async (want: string[]) => {
    for (let i = 0; i < 40; i++) {
      if (JSON.stringify(await mine()) === JSON.stringify(want)) return
      await sleep(250)
    }
    expect(await mine()).toEqual(want)
  }
  const run = async (posix: string, windows: string) =>
    sendInput(conn, terminals[0]!, `${win ? windows : posix}\r`, { id: 'krill-conformance', type: 'desktop' })
  const text = async (staged: boolean) => {
    const d = await orcaGit.diff(conn, worktreeId, 'probe.txt', staged)
    return d.kind === 'text' ? d.modified : d
  }
  const set = (value: string) =>
    run(`printf '${value}\\n' > probe.txt`, `Set-Content -NoNewline -Path probe.txt -Value "${value}\`n"`)

  // 작업 중 변경
  await set('edited')
  await until(['unstaged:M:probe.txt'])
  await orcaGit.discard(conn, worktreeId, { paths: ['probe.txt'], stagedPaths: [] })
  await until([])
  // 스테이지한 변경
  await set('staged')
  await until(['unstaged:M:probe.txt'])
  await orcaGit.act(conn, worktreeId, { op: 'stage', paths: ['probe.txt'] })
  expect(await orcaGit.discard(conn, worktreeId, { paths: [], stagedPaths: ['probe.txt'] })).toEqual({ kept: [] })
  await until([])
  // 둘 다: 스테이지한 것만 버리면 작업 중 변경이 남고, 함께 버리면 모두 사라진다.
  await set('staged')
  await until(['unstaged:M:probe.txt'])
  await orcaGit.act(conn, worktreeId, { op: 'stage', paths: ['probe.txt'] })
  await set('working')
  await until(['staged:M:probe.txt', 'unstaged:M:probe.txt'])
  expect(await orcaGit.discard(conn, worktreeId, { paths: [], stagedPaths: ['probe.txt'] })).toEqual({
    kept: ['probe.txt'],
  })
  await until(['unstaged:M:probe.txt'])
  expect(await text(false)).toBe('working\n')
  await orcaGit.act(conn, worktreeId, { op: 'stage', paths: ['probe.txt'] })
  await set('again')
  await until(['staged:M:probe.txt', 'unstaged:M:probe.txt'])
  await orcaGit.discard(conn, worktreeId, { paths: ['probe.txt'], stagedPaths: ['probe.txt'] })
  await until([])
  // 새 파일
  await run("printf 'x\\n' > fresh.txt", 'Set-Content -Path fresh.txt -Value x')
  await until(['untracked:U:fresh.txt'])
  await orcaGit.discard(conn, worktreeId, { paths: ['fresh.txt'], stagedPaths: [] })
  await until([])
  // 이름 바꾸기
  await run('git mv probe.txt moved.txt', 'git mv probe.txt moved.txt')
  await until(['staged:R:moved.txt'])
  await orcaGit.discard(conn, worktreeId, { paths: [], stagedPaths: ['moved.txt', 'probe.txt'] })
  await until([])
}

test('status, stage, commit, history, branches, diff and files', async () => {
  await makeFiles()
  const before = await orcaGit.status(conn, worktreeId)
  expect(before.branch).toBeTruthy()
  expect(before.changes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ path: 'probe.txt', status: 'U', area: 'untracked' }),
      expect.objectContaining({ path: 'docs/한글 #1.md', status: 'U' }),
    ]),
  )

  const diff = await orcaGit.diff(conn, worktreeId, 'probe.txt', false)
  expect(diff).toEqual({ kind: 'text', original: '', modified: 'hello\n' })

  const root = await orcaFiles.list(conn, worktreeId, '')
  expect(root).toEqual(expect.arrayContaining([{ name: 'docs', dir: true, link: false }]))
  expect(await orcaFiles.list(conn, worktreeId, 'docs')).toEqual([{ name: '한글 #1.md', dir: false, link: false }])
  expect(await orcaFiles.read(conn, worktreeId, 'docs/한글 #1.md')).toMatchObject({ content: 'a\n', truncated: false })

  // 무시 항목: 무시하는 것만, 물은 이름 그대로 온다.
  await sendInput(
    conn,
    terminals[0]!,
    win
      ? 'Set-Content -Path .gitignore -Value "무시 폴더/`n*.skip"\r'
      : "printf '무시 폴더/\\n*.skip\\n' > .gitignore; mkdir -p '무시 폴더' && touch '무시 폴더/a.md'\r",
    { id: 'krill-conformance', type: 'desktop' },
  )
  await sleep(1500)
  expect(await orcaGit.ignored(conn, worktreeId, ['probe.txt', 'docs/한글 #1.md', 'x.skip', '무시 폴더/a.md'])).toEqual(
    ['x.skip', '무시 폴더/a.md'],
  )
  await sendInput(
    conn,
    terminals[0]!,
    win
      ? "Remove-Item .gitignore, '무시 폴더' -Recurse -ErrorAction SilentlyContinue\r"
      : "rm .gitignore '무시 폴더/a.md' && rmdir '무시 폴더'\r",
    { id: 'krill-conformance', type: 'desktop' },
  )
  await sleep(1000)

  await orcaGit.act(conn, worktreeId, { op: 'stage', paths: ['probe.txt', 'docs/한글 #1.md'] })
  const staged = await orcaGit.status(conn, worktreeId)
  expect(staged.changes.every((c) => c.area === 'staged' && c.status === 'A')).toBe(true)
  await orcaGit.act(conn, worktreeId, { op: 'unstage', paths: ['docs/한글 #1.md'] })
  expect((await orcaGit.status(conn, worktreeId)).changes.find((c) => c.path === 'docs/한글 #1.md')?.area).toBe(
    'untracked',
  )

  await orcaGit.act(conn, worktreeId, { op: 'commit', message: 'krill: conformance commit' })
  const history = await orcaGit.history(conn, worktreeId, { limit: 20, all: true })
  const top = history.commits[0]!
  expect(top.subject).toBe('krill: conformance commit')
  expect(top.refs).toContainEqual({ name: before.branch, kind: 'head' })
  expect(top.parents).toHaveLength(1)
  // 커밋 글의 Co-Authored-By는 그대로 두고, 작성자 칸만 없는지 본다.
  for (const c of history.commits) expect(Object.keys(c).join()).not.toMatch(/author/i)

  const branches = await orcaGit.branches(conn, worktreeId)
  expect(branches).toContainEqual({ name: before.branch, kind: 'local', current: true })

  // 갈라진 뒤 커밋한 파일만 비교에 든다. 아직 커밋하지 않은 한글 이름 파일은 빠진다.
  const compared = await orcaGit.compare(conn, worktreeId, top.parents[0]!)
  expect(compared).toMatchObject({
    state: 'ready',
    mergeBase: top.parents[0],
    head: top.id,
    files: [{ path: 'probe.txt', status: 'A', added: 1 }],
  })
  if (compared.state !== 'ready') throw new Error('비교가 준비되지 않았다')
  const { mergeBase, head } = compared
  expect(await orcaGit.compareDiff(conn, worktreeId, { mergeBase, head, path: 'probe.txt' })).toEqual({
    kind: 'text',
    original: '',
    modified: 'hello\n',
  })
  expect(await orcaGit.compare(conn, worktreeId, 'krill-no-such-branch')).toMatchObject({
    state: 'blocked',
    reason: 'invalid-base',
  })

  await discards()

  // 남은 변경이 있으면 브랜치 전환은 orca 오류로 온다.
  await orcaGit.act(conn, worktreeId, { op: 'createBranch', name: `${before.branch}-b`, startPoint: top.id })
  const sw = await orcaGit
    .act(conn, worktreeId, { op: 'switch', name: `${before.branch}-b`, kind: 'local' })
    .catch((e: unknown) => e)
  expect(sw).toBeInstanceOf(OrcaRpcError)

  // revert는 새 커밋을 만든다.
  await orcaGit.act(conn, worktreeId, { op: 'revert', commitId: top.id })
  const after = await orcaGit.history(conn, worktreeId, { limit: 5, all: false })
  expect(after.commits[0]!.parents).toEqual([top.id])
})
