import { OrcaRpcError } from '../src/errors.js'
import { expect, test, vi, beforeEach } from 'vitest'
import { callOrca, type OrcaConnection } from '../src/rpc.js'
import { orcaDeviceTools as tools } from '../src/device-tools.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
const conn = {} as OrcaConnection
const responses: unknown[] = []
const rpc = vi.mocked(callOrca)
beforeEach(() => {
  responses.length = 0
  rpc.mockReset().mockImplementation(async (_conn, _method, _args, schema) => schema.parse(responses.shift()))
})
const automationRef = { id: 'job', updatedAt: 17 }
const timing = {
  name: 'Review',
  timezone: 'Asia/Seoul',
  rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
  missedRunGraceMinutes: 720,
}
const job = { ...automationRef, ...timing, agentId: 'codex', enabled: false, nextRunAt: null, prompt: 'secret' }
const jobs = { automations: [job], items: [{ automationId: 'job', selector: { kind: 'self' } }] }
const repos = {
  repos: [
    { id: 'repo', displayName: 'Local' },
    { id: 'hidden', displayName: 'Hidden', hiddenAt: 1 },
    { id: 'remote', displayName: 'Remote', connectionId: 'ssh' },
    { id: 'nested', displayName: 'Nested', executionHostId: 'ssh:abc' },
  ],
}
const trees = {
  worktrees: [
    { id: 'main', branch: 'main', repoId: 'repo' },
    { id: 'old', branch: 'old', repoId: 'repo', isArchived: true },
  ],
}
const draft = {
  ...timing,
  enabled: false,
  agentId: 'codex',
  repoId: 'repo',
  prompt: 'Review the week',
  dtstart: 12345678,
  workspace: { mode: 'existing', id: 'main', reuseSession: true },
} as const
const creationKey = '998db9c3-6e89-43b5-a62b-b58491f64c11'
test('자동화 등록 시 프로젝트와 작업 공간을 다시 검증하고 중복 방지 키와 실행 대상을 지정한다', async () => {
  responses.push(jobs, repos, trees, repos, trees, { automation: job }, jobs)
  const first = await tools.change(conn, { kind: 'scheduleNew' })
  if (first.page !== 'automations') throw new Error('page')
  expect(first.options?.projects).toEqual([
    { id: 'repo', name: 'Local', folder: false, workspaces: [{ id: 'main', name: 'main' }] },
  ])
  expect(JSON.stringify(first)).not.toContain('secret')
  await tools.change(conn, { kind: 'scheduleCreate', creationKey, draft })
  expect(rpc.mock.calls.at(-2)?.slice(1, 3)).toEqual([
    'automation.create',
    {
      ...timing,
      enabled: false,
      prompt: draft.prompt,
      agentId: 'codex',
      dtstart: draft.dtstart,
      repo: 'id:repo',
      workspace: 'id:main',
      workspaceMode: 'existing',
      reuseSession: true,
      timezoneExplicit: true,
      creationKey,
      destination: { selector: { kind: 'self' } },
    },
  ])
  responses.push(repos, trees, { automation: job }, jobs)
  await tools.change(conn, {
    kind: 'scheduleCreate',
    creationKey,
    draft: { ...draft, workspace: { mode: 'new_per_run', baseBranch: 'main', setupDecision: 'skip' } },
  })
  expect(rpc.mock.calls.at(-2)?.[2]).toMatchObject({
    workspaceMode: 'new_per_run',
    setupDecision: 'skip',
    baseBranch: 'main',
  })
  expect(rpc.mock.calls.at(-2)?.[2]).not.toHaveProperty('workspace')
})
test('자동화 대상이 보관되거나 다른 기기에 있으면 등록하지 않는다', async () => {
  for (const update of [
    { repoId: 'remote' },
    { repoId: 'hidden' },
    { agentId: 'missing' },
    { workspace: { ...draft.workspace, id: 'old' } },
  ]) {
    responses.push(repos, trees)
    await expect(
      tools.change(conn, { kind: 'scheduleCreate', creationKey, draft: { ...draft, ...update } }),
    ).rejects.toThrow()
  }
  expect(rpc.mock.calls.some((c) => c[1] === 'automation.create')).toBe(false)
})
test('Orca가 거부하는 반복 규칙은 저장하지 않고 수정한 일정 필드만 보낸다', async () => {
  const base = { kind: 'scheduleUpdate', ...automationRef } as const
  for (const rrule of ['0 0 31 2 *', 'FREQ=WEEKLY', 'FREQ=DAILY;INTERVAL=3', 'FREQ=DAILY;BYHOUR=24']) {
    responses.push(jobs)
    expect(await tools.change(conn, { ...base, timing: { ...timing, rrule } })).toMatchObject({ invalidRule: true })
  }
  expect(rpc.mock.calls.every((c) => c[1] === 'automation.list')).toBe(true)
  responses.push(jobs, {}, jobs)
  await tools.change(conn, { ...base, timing: { ...timing, rrule: '30 9 * * 1-5', timezone: 'UTC' } })
  expect(rpc.mock.calls.at(-2)?.[2]).toEqual({
    id: 'job',
    expectedOwner: { selector: { kind: 'self' } },
    updates: { rrule: '30 9 * * 1-5', timezone: 'UTC', timezoneExplicit: true },
  })
})
test('실행 기록은 선택한 작업의 상태와 시간만 반환하고 원문과 세션을 제외한다', async () => {
  const run = {
    id: 'run',
    automationId: 'job',
    scheduledFor: 10,
    status: 'completed',
    trigger: 'manual',
    outputSnapshot: { text: 'secret' },
    error: 'secret',
    chatSessionId: 'secret',
  }
  responses.push(jobs, { runs: [run], nextCursor: 'more' })
  const page = await tools.change(conn, { kind: 'scheduleRuns', ...automationRef, cursor: 'prev' })
  expect(page).toMatchObject({ history: { id: 'job', runs: [{ status: 'completed' }], nextCursor: 'more' } })
  expect(JSON.stringify(page)).not.toContain('secret')
  expect(rpc.mock.calls.at(-1)?.[2]).toEqual({
    automationId: 'job',
    expectedOwner: { selector: { kind: 'self' } },
    preview: true,
    limit: 20,
    cursor: 'prev',
  })
  responses.push(jobs, { runs: [{ ...run, automationId: 'other' }] })
  await expect(tools.change(conn, { kind: 'scheduleRuns', ...automationRef })).rejects.toThrow()
})
test('일시 중지한 반복 작업만 제거할 수 있고 수정 시각, 소유자, 이벤트 조건을 확인한다', async () => {
  const remove = { kind: 'scheduleDelete', ...automationRef } as const
  for (const over of [{ enabled: true }, { updatedAt: 18 }, { once: {} }, { on: [{}] }, { bot: {} }]) {
    responses.push({ ...jobs, automations: [{ ...job, ...over }] })
    await expect(tools.change(conn, remove)).rejects.toThrow()
  }
  responses.push({ ...jobs, items: [] })
  await expect(tools.change(conn, remove)).rejects.toThrow()
  expect(rpc.mock.calls.every((c) => c[1] === 'automation.list')).toBe(true)
  responses.push(jobs, {}, jobs)
  await tools.change(conn, remove)
  expect(rpc.mock.calls.at(-2)?.slice(1, 3)).toEqual([
    'automation.delete',
    { id: 'job', expectedOwner: { selector: { kind: 'self' } } },
  ])
})

const install = { kind: 'pluginInstall', source: { kind: 'catalog', pluginKey: 'demo.preview' } } as const
function challenge(stale = false) {
  return new OrcaRpcError('plugins.install', stale ? 'approval_stale' : 'approval_required', 'review', {
    pluginKey: 'demo.preview',
    name: 'Demo',
    version: '1',
    action: 'install',
    isDev: false,
    why: 'review',
    approvalFingerprint: 'ap1-' + (stale ? 'b' : 'a').repeat(32),
    approveFlag: 'private',
    source: {
      kind: 'catalog',
      official: false,
      publisher: 'demo',
      repository: 'demo/preview',
      url: null,
      ref: 'main',
      commit: null,
      path: null,
      catalog: null,
    },
    grants: {
      execution: 'trusted-worker',
      executionDescription: 'worker',
      capabilities: [{ kind: 'read', description: 'workspace' }],
      contributions: [{ kind: 'commands', name: 'Preview' }],
      replacements: [{ command: 'preview', action: 'open' }],
    },
  })
}
async function startReview() {
  rpc.mockRejectedValueOnce(challenge())
  responses.push([], [])
  const result = await tools.change(conn, install)
  if (result.page !== 'plugins' || !result.review) throw new Error('review')
  expect(result.review.details).toContain('open → preview')
  expect(JSON.stringify(result)).not.toMatch(/ap1-|private/)
  return { kind: 'pluginApprove', token: result.review.token } as const
}
test('플러그인 승인은 기기와 요청에 묶이고 내용이 바뀌면 다시 검토한다', async () => {
  const approve = await startReview()
  await expect(tools.change({}, approve)).rejects.toThrow()
  rpc.mockRejectedValueOnce(challenge(true))
  responses.push([], [])
  const result = await tools.change(conn, approve)
  if (result.page !== 'plugins' || !result.review) throw new Error('review')
  expect(result.review.stale).toBe(true)
  await expect(tools.change(conn, approve)).rejects.toThrow()
  responses.push({}, [], [])
  const next = { ...approve, token: result.review.token }
  await tools.change(conn, next)
  await expect(tools.change(conn, next)).rejects.toThrow()
  expect(rpc.mock.calls.filter((c) => c[1] === 'plugins.install').map((c) => c[2])).toEqual([
    { source: install.source },
    ...['a', 'b'].map((v) => ({ source: install.source, approvalFingerprint: 'ap1-' + v.repeat(32) })),
  ])
})
test('취소했거나 5분이 지난 설치 요청은 승인할 수 없다', async () => {
  const approve = await startReview()
  responses.push([], [])
  await tools.change(conn, { ...approve, kind: 'pluginCancel' })
  await expect(tools.change(conn, approve)).rejects.toThrow()
  const next = await startReview()
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 300001)
  try {
    await expect(tools.change(conn, next)).rejects.toThrow()
  } finally {
    now.mockRestore()
  }
})
test('공식 카탈로그와 팀 플러그인을 보호하고 기기의 내부 정보는 전송하지 않는다', async () => {
  const p = {
    pluginKey: 'demo.preview',
    name: 'Preview',
    publisher: 'demo',
    status: 'running',
    version: '1',
    needsReconsent: false,
    requiredByTeam: true,
    bundled: false,
    isDev: false,
    source: { kind: 'git', reference: 'secret' },
    consentFingerprint: 'secret',
  }
  const catalog = { id: 'orca', name: 'Orca', ref: 'main', url: 'https://example.org', official: true, stale: false }
  responses.push([p], [catalog], [p], [p], [catalog])
  expect(JSON.stringify(await tools.get(conn, 'plugins'))).not.toContain('secret')
  await expect(
    tools.change(conn, { kind: 'pluginAction', action: 'remove', version: '1', id: p.pluginKey }),
  ).rejects.toThrow()
  await expect(tools.change(conn, { kind: 'pluginCatalogRemove', id: 'orca' })).rejects.toThrow()
  expect(rpc.mock.calls.every((c) => ['plugins.list', 'plugins.catalogList'].includes(c[1]))).toBe(true)
})
test('카탈로그 추가 승인은 검토한 저장소에만 사용한다', async () => {
  const fingerprint = 'cat1-' + 'a'.repeat(32)
  rpc.mockRejectedValueOnce(
    new OrcaRpcError('plugins.catalogAdd', 'approval_required', 'review', {
      kind: 'catalog',
      catalog: { url: 'https://example.org/demo', owner: null, repository: null, ref: 'main' },
      approvalFingerprint: fingerprint,
      grants: ['list'],
      why: 'trust',
    }),
  )
  responses.push([], [], {}, [], [])
  const r = await tools.change(conn, { kind: 'pluginCatalogAdd', input: 'demo/catalog' })
  if (r.page !== 'plugins' || !r.review) throw new Error('catalog')
  await tools.change(conn, { kind: 'pluginApprove', token: r.review.token })
  expect(rpc.mock.calls[3]?.[2]).toEqual({ input: 'demo/catalog', approvalFingerprint: fingerprint })
})

test('개발 폴더를 검토한 기기와 경로에만 일회성 승인을 적용한다', async () => {
  const path = '/projects/Plugin Demo'
  const request = { kind: 'pluginDev', action: 'load', path } as const
  const data = { ...(challenge().data as object), action: 'dev-load', isDev: true, source: undefined }
  rpc.mockRejectedValueOnce(new OrcaRpcError('plugins.devLoad', 'approval_required', 'review', data))
  responses.push([], [])
  const page = await tools.change(conn, request)
  if (page.page !== 'plugins' || !page.review) throw new Error('review')
  expect(page.review.development).toBe(true)
  expect(page.review.details).toContain(path)
  expect(JSON.stringify(page)).not.toContain('ap1-')
  const approve = { kind: 'pluginApprove', token: page.review.token } as const
  await expect(tools.change({} as OrcaConnection, approve)).rejects.toThrow()
  responses.push({}, [], [])
  await tools.change(conn, approve)
  await expect(tools.change(conn, approve)).rejects.toThrow()
  expect(rpc.mock.calls.filter((c) => c[1] === 'plugins.devLoad').map((c) => c[2])).toEqual([
    { path },
    { path, approvalFingerprint: 'ap1-' + 'a'.repeat(32) },
  ])
  rpc.mockRejectedValueOnce(
    new OrcaRpcError('plugins.devLoad', 'approval_required', 'review', { ...data, isDev: false }),
  )
  await expect(tools.change(conn, request)).rejects.toThrow()
})
test('개발 폴더 등록 해제는 설치 삭제와 구분하며 버전과 팀 관리를 다시 확인한다', async () => {
  const item = {
    pluginKey: 'demo.dev',
    version: '1',
    name: 'Dev',
    publisher: 'Demo',
    isDev: true,
    devChangeCount: 3,
    needsReconsent: false,
    status: 'idle',
    rootDir: '/private/path',
  }
  const edit = { kind: 'pluginAction', action: 'unload', id: item.pluginKey, version: '1' } as const
  responses.push([item], [])
  const page = await tools.get(conn, 'plugins')
  expect(page).toMatchObject({ items: [{ development: true, unloadable: true, removable: false, changes: 3 }] })
  expect(JSON.stringify(page)).not.toContain('/private/path')
  for (const patch of [{ version: '2' }, { isDev: false }, { requiredByTeam: true }, { bundled: true }]) {
    responses.push([{ ...item, ...patch }])
    await expect(tools.change(conn, edit)).rejects.toThrow()
  }
  responses.push([item], {}, [], [], {}, [], [])
  await tools.change(conn, edit)
  await tools.change(conn, { kind: 'pluginDev', action: 'unload', path: '/tmp/invalid' })
  expect(rpc.mock.calls.filter((c) => c[1] === 'plugins.devUnload').map((c) => c[2])).toEqual([
    { pluginKey: item.pluginKey },
    { path: '/tmp/invalid' },
  ])
  expect(rpc.mock.calls.some((c) => c[1] === 'plugins.uninstall')).toBe(false)
})

test('카탈로그에서 선택한 ID와 다른 출처는 승인할 수 없다', async () => {
  const edit = {
    kind: 'pluginInstall',
    source: { kind: 'catalog', pluginKey: 'demo.preview', catalog: 'selected' },
  } as const
  const review = challenge()
  const data = review.data as { source: Record<string, unknown> }
  function answer(id: string) {
    return new OrcaRpcError('plugins.install', 'approval_required', 'review', {
      ...data,
      source: { ...data.source, catalog: { id, name: 'Demo', url: 'https://example.org/demo', official: false } },
    })
  }
  rpc.mockRejectedValueOnce(answer('other'))
  await expect(tools.change(conn, edit)).rejects.toThrow()
  expect(rpc).toHaveBeenCalledTimes(1)
  rpc.mockRejectedValueOnce(answer('selected'))
  responses.push([], [])
  const result = await tools.change(conn, edit)
  if (result.page !== 'plugins' || !result.review) throw Error('review')
  expect(result.review.details).toContain('Demo · selected · https://example.org/demo')
  expect(rpc.mock.calls[1]?.[2]).toEqual({ source: edit.source })
})
test('카탈로그 요청의 브랜치가 바뀌면 승인을 만들지 않는다', async () => {
  const edit = { kind: 'pluginCatalogAdd', input: 'demo/catalog', ref: 'release/stable' } as const
  rpc.mockRejectedValueOnce(
    new OrcaRpcError('plugins.catalogAdd', 'approval_required', 'review', {
      kind: 'catalog',
      catalog: { url: 'https://example.org/demo', owner: null, repository: null, ref: 'main' },
      approvalFingerprint: 'ap1-' + 'a'.repeat(32),
      grants: ['list'],
      why: 'trust',
    }),
  )
  await expect(tools.change(conn, edit)).rejects.toThrow()
  expect(rpc.mock.calls[0]?.[2]).toEqual({ input: 'demo/catalog', ref: 'release/stable' })
})
