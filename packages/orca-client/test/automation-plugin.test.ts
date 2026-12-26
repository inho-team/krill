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
test('when registering an automation, revalidates the project and workspace and sets the deduplication key and run target', async () => {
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
test('does not register if the automation target is archived or on another device', async () => {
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
test('does not save recurrence rules that Orca rejects, and sends only the edited schedule fields', async () => {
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
test('run history returns only the state and times of the chosen task, without original text or sessions', async () => {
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
test('only a paused recurring task can be removed, after checking the edit time, owner and event condition', async () => {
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
test('plugin approval is bound to the device and request, and is reviewed again if the content changes', async () => {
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
test('an install request that was cancelled or is over 5 minutes old cannot be approved', async () => {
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
test("protects the official catalog and team plugins and does not send the device's internal info", async () => {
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
test('uses the approval to add a catalog only for the reviewed repository', async () => {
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

test('applies the one-time approval of a development folder only to the reviewed device and path', async () => {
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
test('distinguishes unregistering a development folder from uninstalling, and rechecks the version and team management', async () => {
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

test('a source that differs from the ID chosen in the catalog cannot be approved', async () => {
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
test('does not create an approval if the branch of a catalog request changes', async () => {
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
