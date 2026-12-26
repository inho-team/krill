import { EventEmitter } from 'node:events'
import type { AgentStatusSink, AgentStreamSink, HostState, TerminalStreamSink } from '@pitter/orca-client'
import type { OrcaDeps } from '../src/orca/orca-deps.js'

/** A fake orca for tests. Only the behavior of the server is looked at, without real RPC. */
export function fakeOrca(over: Partial<OrcaDeps> = {}) {
  const streams: { handle: string; sink: TerminalStreamSink; closed: boolean; cols: number; rows: number }[] = []
  const sent: { handle: string; data: string; client?: string }[] = []
  const statusSubs: { hostId: string; sink: AgentStatusSink; closed: boolean }[] = []
  const agentStreams: { sessionId: string; sink: AgentStreamSink; closed: boolean; suggestions: boolean }[] = []
  const conns: { state: HostState; emit(e: string, s: HostState): boolean }[] = []
  const agentCalls: { method: string; args: unknown[] }[] = []
  const rec =
    (method: string, result?: unknown) =>
    async (...args: unknown[]) => {
      agentCalls.push({ method, args: args.slice(1) })
      return result as never
    }
  const deps: OrcaDeps = {
    setOrcaClientHome: () => undefined,
    pairFromCode: async () => ({
      connection: { endpoint: 'ws://fake' },
      status: { runtimeId: 'r', appVersion: '1.4.310', runtimeProtocolVersion: 3 },
    }),
    localPairingCode: async () => 'orca://pair?local-secret',
    localControlPairing: async () => ({ code: 'orca://pair?control-secret', deviceId: 'dev' }),
    revokeLocalPairing: async () => undefined,
    computer: {} as never,
    hostConnection: () => {
      const e = new EventEmitter() as EventEmitter & {
        state: HostState
        start(): void
        stop(): void
        reportFailure(r: string): void
      }
      e.state = { kind: 'connecting' }
      conns.push(e)
      e.start = () => {
        e.state = { kind: 'connected', version: { verified: true, appVersion: '1.4.310', protocol: 3 }, latencyMs: 12 }
        e.emit('state', e.state)
      }
      e.stop = () => undefined
      e.reportFailure = () => undefined
      return e
    },
    listRepos: async () => [{ id: 'repo-1', name: 'krill', path: '/p/krill', hidden: false }],
    listProjectGroups: async () => [],
    listWorktrees: async () => ({
      truncated: false,
      worktrees: [{ id: 'wt-1', repoId: 'repo-1', branch: 'main', path: '/p/krill', isMain: true }],
    }),
    listTerminals: async () => [{ handle: 'term-1', worktreeId: 'wt-1', title: 'zsh', live: true }],
    startTerminalAgent: async (_c, ...args) => {
      agentCalls.push({ method: 'startTerminalAgent', args })
      return { handle: 'term-agent', warning: 'launch warning' }
    },
    launchTerminalAgent: rec('launchTerminalAgent', { terminalId: 'new-agent-term', delivered: true }),
    createTerminal: async (_c, ...args) => {
      agentCalls.push({ method: 'createTerminal', args })
      return { handle: 'term-new' }
    },
    quickCommands: async () => [],
    changeTerminalBuffer: async () => {},
    setPaneTitle: async (_c, _h, title) => title.trim() || null,
    createTerminalAt: rec('createTerminalAt', { handle: 'term-at' }),
    closeTerminal: async () => undefined,
    sendInput: async (_c, handle, data, client) => {
      sent.push({ handle, data, client: client.type })
    },
    listTerminalsPage: async () => ({ terminals: [], truncated: false }),
    createTerminalOnce: rec('createOnce', { handle: 'term-new' }),
    readTerminal: rec('readTerminal', { lines: [], limited: false, screenUnavailable: false }),
    sendToTerminal: rec('sendToTerminal'),
    terminalOccupant: rec('occupant', 'none'),
    closeTerminalChecked: rec('closeChecked', true),
    updateViewport: async () => ({}),
    openTerminalStream: async (_c, handle, opts, sink) => {
      const s = { handle, sink, closed: false, cols: opts.cols, rows: opts.rows }
      streams.push(s)
      return { close: () => (s.closed = true) }
    },
    agentPlaces: async () => 0,
    agentRoot: async (_c, id) => id,
    listOpenAgents: async () => ({ agents: [], truncated: false }),
    assistantWorktree: async () => 'private',
    botFolder: async (_c, path) => 'home::' + path,
    listAgents: async () => ['claude', 'codex', 'pi'],
    subscribeAgentStatus: async (_c, hostId, sink) => {
      const s = { hostId, sink, closed: false }
      statusSubs.push(s)
      return { close: () => (s.closed = true) }
    },
    openAgentStream: async (_c, sessionId, sink, suggestions = false) => {
      const s = { sessionId, sink, closed: false, suggestions }
      agentStreams.push(s)
      return { close: () => (s.closed = true) }
    },
    createAgentSession: rec('create', { sessionId: 'sess-new', fence: 1 }),
    createEmptyAgentSession: rec('createEmpty'),
    createWorktree: rec('createWorktree', {
      id: 'wt-new',
      branch: 'fix',
      path: '/p/fix',
      setupSkipped: false,
      baseChanged: false,
    }),
    pinWorktree: rec('pinWorktree', undefined),
    removeWorktree: rec('removeWorktree', { state: 'removed', branch: 'kept', scriptSkipped: false }),
    mergedWorktrees: async () => [],
    atRiskFiles: async () => ({ count: 0, samples: [], paths: [], complete: true }),
    defaultBaseRef: rec('defaultBaseRef', 'main'),
    searchBaseRefs: rec('searchBaseRefs', ['main', 'origin/main']),
    sendToAgent: async (_c, a) => {
      agentCalls.push({ method: 'sendToAgent', args: [a] })
      return { sessionId: a.id, delivery: 'submitted' as const }
    },
    waitForAgent: rec('wait', { status: 'unproven', reason: 'receipt_unavailable' }),
    readAgent: rec('read', { kind: 'chat', entries: [], limited: false }),
    sendAgentMessage: rec('send', { fence: 5 }),
    clearAgentSession: rec('clear', { fence: 6 }),
    uploadAgentImage: rec('upload', '/store/el.png'),
    attachAgentFiles: async (_c, a) => {
      agentCalls.push({ method: 'attach', args: [a.sessionId, a.files.map((f) => [f.name, f.bytes.toString()])] })
      return { text: a.text, images: a.files.map((f) => `/store/${f.name}`) }
    },
    speech: {
      setup: rec('speech.setup', { enabled: false, models: [] }),
      manage: rec('speech.manage', { setup: { enabled: false, models: [] } }),
      use: rec('speech.use', { enabled: true, modelId: 'm1', models: [] }),
      download: rec('speech.download'),
      start: rec('speech.start'),
      chunk: rec('speech.chunk', { text: 'hello' }),
      finish: rec('speech.finish', { text: 'hello there' }),
      cancel: rec('speech.cancel'),
    },
    stopAgent: rec('stop'),
    respondApproval: rec('approve'),
    respondQuestion: rec('answer'),
    changeQueue: rec('queue'),
    agentOptions: rec('options', { models: [], current: { model: 'opus' } }),
    agentModelCatalog: rec('catalog', []),
    rememberCodexPicks: rec('rememberCodexPicks'),
    setAgentOption: rec('setOption'),
    closeAgentSession: rec('close'),
    agentLoad: rec('load', { working: false, asks: 0, queued: 0, background: 0 }),
    holdAgentSession: rec('hold'),
    readChatImage: async (_c, worktree, path) => {
      agentCalls.push({ method: 'readChatImage', args: [worktree, path] })
      return { ok: true, mimeType: 'image/png', data: 'AAAA' }
    },
    readLinkPreview: async (_c, url) => {
      agentCalls.push({ method: 'readLinkPreview', args: [url] })
      return null
    },
    readAgentVisual: async (_c, session, file, o) => {
      agentCalls.push({ method: 'readAgentVisual', args: [session, file, o.lang] })
      return { ok: true, html: '<p>picture</p>', isolated: false, links: [] }
    },
    agentProviderSession: rec('provider', { key: 'claude', id: 'prov-1' }),
    resizeForClient: async (_c, handle, _client, size) => {
      agentCalls.push({ method: 'resizeForClient', args: [handle, size] })
      return size === 'restore'
        ? { mode: 'desktop-fit' as const, cols: 120, rows: 40 }
        : { mode: 'mobile-fit' as const, ...size }
    },
    git: {
      resolve: async (_c, wt, path, fix) => {
        agentCalls.push({ method: 'git.resolve', args: [wt, path, fix] })
      },
      status: async (_c, wt) => {
        agentCalls.push({ method: 'git.status', args: [wt] })
        return {
          branch: 'main',
          head: null,
          hasUpstream: false,
          ahead: 0,
          behind: 0,
          changes: [],
          operation: 'unknown',
        }
      },
      history: async (_c, wt, o) => {
        agentCalls.push({ method: 'git.history', args: [wt, o] })
        return { commits: [], hasMore: false }
      },
      branches: async (_c, wt) => {
        agentCalls.push({ method: 'git.branches', args: [wt] })
        return [{ name: 'main', kind: 'local' as const, current: true }]
      },
      commitDraft: async () => ({ kind: 'disabled' }) as const,
      blame: async () => ({ kind: 'unavailable' }) as const,
      diff: async (_c, wt, path, staged, encoding) => {
        agentCalls.push({ method: 'git.diff', args: [wt, path, staged, ...(encoding ? [encoding] : [])] })
        return { kind: 'text' as const, original: '', modified: 'x\n' }
      },
      ignored: async (_c, wt, paths) => {
        agentCalls.push({ method: 'git.ignored', args: [wt, paths] })
        return paths.filter((p) => p.startsWith('dist'))
      },
      compare: async (_c, wt, base) => {
        agentCalls.push({ method: 'git.compare', args: [wt, base] })
        return { state: 'ready', base, mergeBase: 'a'.repeat(40), head: 'b'.repeat(40), files: [] }
      },
      compareDiff: async (_c, wt, a, encoding) => {
        agentCalls.push({ method: 'git.compareDiff', args: [wt, a, ...(encoding ? [encoding] : [])] })
        return { kind: 'text', original: 'a\n', modified: 'b\n' }
      },
      discard: async (_c, wt, a) => {
        agentCalls.push({ method: 'git.discard', args: [wt, a] })
        return { kept: [] }
      },
      act: async (_c, wt, action) => {
        agentCalls.push({ method: 'git.act', args: [wt, action] })
        return { ok: true as const }
      },
    },
    reviews: {
      repo: async () => ({ owner: 'me', repo: 'app' }),
      eligibility: async (_c, a) => {
        agentCalls.push({ method: 'review.eligibility', args: [a] })
        return { provider: 'github', block: null, review: null, lookup: 'not_found', base: 'origin/main' }
      },
      forBranch: async (_c, a) => {
        agentCalls.push({ method: 'review.forBranch', args: [a] })
        return null
      },
      create: async (_c, a) => {
        agentCalls.push({ method: 'review.create', args: [a] })
        return { state: 'created', number: 7, url: 'https://github.com/me/app/pull/7' }
      },
      checks: async (_c, a) => {
        agentCalls.push({ method: 'review.checks', args: [a] })
        return []
      },
      check: async () => null,
      rerun: async (_c, a) => {
        agentCalls.push({ method: 'review.rerun', args: [a] })
        return 1
      },
    },
    deviceTools: {
      get: async () => ({ page: 'profiles', items: [] }),
      change: async () => ({ page: 'profiles', items: [] }),
    },
    quickLibrary: { get: async () => ({ items: [], agents: [] }), change: async () => ({ items: [], agents: [] }) },
    cleanupRules: {
      report: async () => ({ runs: [], running: false, nextRunAt: null }),
      get: async () => {
        throw new Error('no rules')
      },
      preview: async () => ({ kept: 0, remove: [] }),
      save: async (_, input) => input.rules,
    },
    launchPreferences: {
      chatPermissions: async () => ({ kind: 'legacy', mode: 'ask' }),
      changeChatPermission: async (_, edit) => ({ kind: 'legacy', mode: edit.mode }),
      details: async (_, agent) => ({ agent, revision: 'a'.repeat(64) }),
      changeDetails: async () => {
        throw new Error('missing agent')
      },
      get: async () => ({ defaultAgent: null, canChoose: false, agents: [] }),
      change: async () => {
        throw new Error('missing agent')
      },
    },
    projectPreferences: {
      visibility: async () => {
        throw new Error()
      },
      changeVisibility: async () => {
        throw new Error()
      },
      hooks: async () => ({
        revision: 'a'.repeat(64),
        fields: { setupRunPolicy: 'ask', commandSourcePolicy: 'auto', setup: '', archive: '' },
      }),
      setupPreview: async () => ({
        command: 'echo setup',
        revision: 'a'.repeat(64),
        approvedSetupHash: 'b'.repeat(64),
      }),
      integrations: async () => ({ ghAccount: null, defaultJiraProject: null, upstream: null }),
      changeBinding: async () => ({ ghAccount: null, defaultJiraProject: null, upstream: null }),
      syncFork: async () => ({ status: 'up-to-date' as const, ahead: 0, behind: 0 }),
      changeHooks: async (_h, edit) => ({ revision: 'b'.repeat(64), fields: edit.fields }),
      gitDefaults: async () => ({ enabled: null }),
      actionCatalog: async (_h, q) => ({
        agent: q.agent,
        origin: 'spec' as const,
        dynamic: true,
        models: [],
        current: null,
      }),
      action: async () => ({ fields: {}, revision: 'a'.repeat(64), boundAgent: false, boundArgs: false }),
      changeAction: async (_id, edit) => ({
        fields: edit.fields,
        revision: 'b'.repeat(64),
        boundAgent: false,
        boundArgs: false,
      }),
      list: async () => [],
      change: async () => {
        throw new Error('missing project')
      },
    },
    hostPreferences: {
      get: async () => ({ values: {}, writable: [] }),
      patch: async () => ({ values: {}, writable: [] }),
    },
    usage: { history: rec('usage.history', { stats: null }), get: async () => [] },
    machine: {
      ports: async () => ({
        ports: [{ id: 'p', port: 5173, url: 'http://localhost:5173', kind: 'external' as const }],
      }),
      stopPort: async (_c, a) => {
        agentCalls.push({ method: 'machine.stopPort', args: [a] })
        return { state: 'stopped' as const }
      },
      resources: async () => ({
        memory: { used: 1, total: 2, percent: 50 },
        cores: 8,
        orca: { memory: 1, cpu: 1 },
        worktrees: [],
      }),
      updates: async () => ({ supported: true, updates: [] }),
      runUpdate: async (_c, agent) => {
        agentCalls.push({ method: 'machine.runUpdate', args: [agent] })
        return { state: 'done' as const }
      },
    },
    // Default for the device section: a tunnel cannot be opened (device tests replace it with device-fakes).
    openTunnel: async () => {
      throw new Error('the fake orca has no tunnel')
    },
    emulator: {
      availability: async () => ({ platform: 'darwin', iosReady: false, android: { sdkFound: false }, message: '' }),
      listDevices: async () => [],
      attach: async () => {
        throw new Error('the fake orca has no emulator')
      },
      shutdown: async () => undefined,
      button: async () => undefined,
      rotate: async () => undefined,
      type: async () => undefined,
      paste: async () => undefined,
      inputBlocked: async () => false,
      logcat: async () => [],
    },
    adb: () => {
      throw new Error('the fake orca has no adb')
    },
    startScrcpy: async () => {
      throw new Error('the fake orca has no scrcpy')
    },
    files: {
      format: async () => ({ kind: 'skipped' }),
      list: async (_c, wt, path) => {
        agentCalls.push({ method: 'files.list', args: [wt, path] })
        return [{ name: 'docs', dir: true, link: false }]
      },
      read: async (_c, wt, path) => {
        agentCalls.push({ method: 'files.read', args: [wt, path] })
        return { path, content: 'a\n', truncated: false, size: 2, version: 'v1' }
      },
      chunk: async (_c, wt, a) => {
        agentCalls.push({ method: 'files.chunk', args: [wt, a] })
        return undefined
      },
      docChunk: async (_c, wt, a) => {
        agentCalls.push({ method: 'files.docChunk', args: [wt, a] })
        return 'missing'
      },
      write: async (_c, wt, a) => {
        agentCalls.push({ method: 'files.write', args: [wt, a] })
        return { state: 'saved', version: 'v2' }
      },
      create: async (_c, wt, path) => {
        agentCalls.push({ method: 'files.create', args: [wt, path] })
        return { state: 'done' }
      },
      rename: async (_c, wt, a) => {
        agentCalls.push({ method: 'files.rename', args: [wt, a] })
        return { state: 'done' }
      },
      remove: async (_c, wt, a) => {
        agentCalls.push({ method: 'files.remove', args: [wt, a] })
      },
      find: async (_c, wt, query) => {
        agentCalls.push({ method: 'files.find', args: [wt, query] })
        return { files: [{ path: 'docs/a.md', binary: false }], truncated: false }
      },
      search: async (_c, wt, a) => {
        agentCalls.push({ method: 'files.search', args: [wt, a] })
        return { files: [], total: 0, truncated: false }
      },
    },
    terminalFiles: {
      image: rec('terminal.image', '/tmp/paste/a.png'),
      drop: rec('terminal.drop', '.orca/drops/1/a.txt'),
      running: rec('terminal.running', { state: 'idle' }),
      rename: rec('terminal.rename'),
    },
    ...over,
  }
  /** Makes it look as if the orca app is off on every device. */
  const disconnect = (reason: string) => {
    for (const c of conns) {
      c.state = { kind: 'disconnected', reason, retryAt: 0 }
      c.emit('state', c.state)
    }
  }
  return { deps, streams, sent, statusSubs, agentStreams, agentCalls, conns, disconnect }
}
