// B2 시험: orca git·files RPC의 실제 응답 모양을 시험 워크트리에서 본다(버리는 시험).
import { loadDevHost, prepareDevHome } from '../../packages/orca-client/conformance/dev-hosts.js'
import { raw } from '../../packages/orca-client/conformance/raw.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from '../../packages/orca-client/conformance/scratch.js'

const host = process.env.HOST ?? 'macbook'
prepareDevHome()
const conn = loadDevHost(host)
const wt = await prepareScratchWorktree(conn)
const sel = `id:${wt.id}`
const show = (label: string, v: unknown) => {
  // 개인 경로는 줄인다.
  const text = JSON.stringify(v, null, 1).replace(/\/Users\/[^/"]+/g, '~').replace(/C:\\\\Users\\\\[^\\"]+/g, '~')
  console.log(`== ${label}\n${text.slice(0, 1500)}`)
}
const call = async (m: string, p: unknown) => {
  try {
    const r = await raw(conn, m, p)
    show(m, r)
    return r
  } catch (e) {
    show(`${m} ERROR`, (e as Error).message)
    return undefined
  }
}
try {
  await call('files.readDir', { worktree: sel, relativePath: '' })
  // 파일 쓰기 RPC는 expectedExecutionHostId가 필요하다. 시험 파일은 터미널 명령으로 만든다.
  await call('terminal.create', {
    worktree: sel,
    title: 'probe',
    command: 'mkdir -p docs && printf "hello\\n" > probe.txt && printf "a\\n" > docs/a.md && echo x >> README.md; exit',
  })
  await new Promise((r) => setTimeout(r, 3000))
  await call('files.readDir', { worktree: sel, relativePath: '' })
  await call('files.readDir', { worktree: sel, relativePath: 'docs' })
  await call('files.read', { worktree: sel, relativePath: 'probe.txt' })
  await call('git.status', { worktree: sel })
  await call('git.diff', { worktree: sel, filePath: 'probe.txt', staged: false })
  await call('git.stage', { worktree: sel, filePath: 'probe.txt' })
  await call('git.bulkStage', { worktree: sel, filePaths: ['docs/a.md'] })
  await call('git.bulkUnstage', { worktree: sel, filePaths: ['docs/a.md'] })
  await call('git.status', { worktree: sel })
  await call('git.commit', { worktree: sel, message: 'probe: add file' })
  await call('git.status', { worktree: sel })
  const h = (await call('git.history', { worktree: sel, limit: 5, refs: 'all' })) as Record<string, unknown> | undefined
  await call('git.localBranches', { worktree: sel })
  await call('git.refs', { worktree: sel })
  await call('git.upstreamStatus', { worktree: sel })
  const items = (h as { items?: { id: string }[] } | undefined)?.items ?? []
  await call('git.createBranch', { worktree: sel, name: 'probe-branch', startPoint: items[0]?.id })
  await call('git.switchBranch', { worktree: sel, target: { kind: 'local', name: 'probe-branch' } })
  await call('git.localBranches', { worktree: sel })
  await call('git.fetch', { worktree: sel })
  await call('git.revert', { worktree: sel, commitId: items[0]?.id })
  await call('git.history', { worktree: sel, limit: 3, refs: 'head' })
} finally {
  await destroyScratchWorktrees(conn)
}
