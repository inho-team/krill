import { HistoryQuery, SpeechChange } from '@pitter/protocol'
import { VisibilityQuery, VisibilityEdit } from '@pitter/protocol'
import {
  ToolPage,
  ToolChange,
  QuickChange,
  CleanupDraft,
  PreviewRequest,
  ChangeChatPermission,
  LaunchAgent,
  LaunchDetailEdit,
  LaunchEdit,
  GitDefaultsQuery,
  ActionCatalogQuery,
  BindingEdit,
  IntegrationQuery,
  SyncProjectFork,
  SetupQuery,
  ReadHooks,
  EditHooks,
  ProjectActionQuery,
  ProjectActionEdit,
  ProjectChange,
  ShellChoice,
  HostPreferenceChange,
  DEFAULT_SETTINGS,
  mergeSettings,
  SettingsPatch,
  type ApiError,
  type PitterSettings,
} from '@pitter/protocol'
import type { Hono } from 'hono'
import type { HostsService } from './hosts-service.js'
import { toApiError } from './http.js'

export type SettingsStore = {
  getSetting<T>(key: string, fallback: T): T
  setSetting(key: string, value: unknown): void
}

const KEY = 'pitter.settings'

/** 저장된 설정(옛 형식이어도 기본값과 합친다). */
export function readSettings(store: SettingsStore): PitterSettings {
  return mergeSettings(DEFAULT_SETTINGS, store.getSetting<unknown>(KEY, null))
}

/** 설정과 기기별 엔진 사용량. 폰도 같은 경로를 쓴다(모바일 설정 화면). */
export function mountSettingsRoutes(
  app: Hono,
  hosts: HostsService,
  store: SettingsStore,
  suggestions?: (enabled: boolean) => void,
): void {
  app.get('/api/v1/settings', (c) => c.json(readSettings(store)))
  app.patch('/api/v1/settings', async (c) => {
    const body = SettingsPatch.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ code: 'bad_request', message: '설정 형식이 맞지 않다.' } satisfies ApiError, 400)
    const next = mergeSettings(readSettings(store), body.data)
    store.setSetting(KEY, next)
    if (body.data.nativeChatPromptSuggestions !== undefined) suggestions?.(next.nativeChatPromptSuggestions)
    return c.json(next)
  })
  // URL과 쿼리 문자열은 요청 경로와 오류 기록에 남기지 않는다.
  app.post('/api/v1/hosts/:id/link-preview', async (c) => {
    c.header('Cache-Control', 'no-store')
    if (!readSettings(store).nativeChatLinkPreviews) return c.json(null)
    const input = PreviewRequest.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json(null)
    try {
      return c.json(await hosts.previewLink(c.req.param('id'), input.data.url, c.req.raw.signal))
    } catch {
      return c.json(null)
    }
  })
  app.get('/api/v1/hosts/:id/usage', async (c) => {
    const hostId = c.req.param('id')
    try {
      const u = hosts.usageFor(hostId)
      const engines = await u.usage.get(u.conn, { refresh: c.req.query('refresh') === '1' })
      return c.json({ hostId, engines })
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
}

// 외부 리스너에는 등록하지 않는다. 연결한 기기의 전역 설정이 바뀐다.
export function mountHostPreferenceRoutes(app: Hono, hosts: HostsService) {
  app.post('/api/v1/hosts/:id/usage/history', async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = HistoryQuery.safeParse(await c.req.json().catch(() => null))
    if (!q.success) return c.json({ code: 'bad_request', message: '사용량 조회 조건을 확인해 주세요.' }, 400)
    try {
      const { conn, usage } = hosts.usageFor(c.req.param('id'))
      return c.json(await usage.history(conn, q.data))
    } catch {
      return c.json({ code: 'unavailable', message: '기기에서 사용량을 읽지 못했습니다.' }, 502)
    }
  })
  app.patch('/api/v1/hosts/:id/speech/settings', async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = SpeechChange.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ code: 'bad_request', message: '잘못된 받아쓰기 설정입니다.' }, 400)
    try {
      const { conn, speech } = hosts.speechFor(c.req.param('id'))
      return c.json(await speech.manage(conn, parsed.data, c.req.query('lang') === 'en' ? 'en' : 'ko'))
    } catch {
      // 키 검증 실패 응답에는 원문이 섞일 수 있다.
      return c.json({ code: 'unavailable', message: '받아쓰기 설정을 처리할 수 없습니다.' }, 502)
    }
  })
  const shellPath = '/api/v1/hosts/:id/terminal-shell'
  app.get(shellPath, (c) => {
    c.header('Cache-Control', 'no-store')
    try {
      return c.json(hosts.terminalShell(c.req.param('id')))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.patch(shellPath, async (c) => {
    const parsed = ShellChoice.safeParse(await c.req.json().catch(() => null))
    try {
      const saved = parsed.success && hosts.setTerminalShell(c.req.param('id'), parsed.data)
      if (!saved)
        return c.json({ code: 'bad_request', message: '이 기기에서 사용할 수 없는 셸입니다.' } satisfies ApiError, 400)
      return c.json(saved)
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  const toolsPath = '/api/v1/hosts/:id/device-tools'
  app.get('/api/v1/hosts/:id/device-tools/:page', async (c) => {
    c.header('Cache-Control', 'no-store')
    const page = ToolPage.safeParse(c.req.param('page'))
    if (!page.success) return c.json({ code: 'bad_request', message: '지원하지 않는 화면입니다.' }, 400)
    try {
      const { conn, tools } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await tools.get(conn, page.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json({ ...body, message: '기기에서 목록을 가져올 수 없습니다.' }, status)
    }
  })
  app.patch(toolsPath, async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = ToolChange.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return c.json({ code: 'bad_request', message: '항목과 변경 내용을 확인하세요.' } satisfies ApiError, 400)
    try {
      const { conn, tools } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await tools.change(conn, parsed.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json({ ...body, message: 'Orca에서 권한과 최신 상태를 확인하세요.' }, status)
    }
  })
  const quickPath = '/api/v1/hosts/:id/quick-commands'
  app.get(quickPath, async (c) => {
    c.header('Cache-Control', 'no-store')
    try {
      const { conn, quick } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await quick.get(conn))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.patch(quickPath, async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = QuickChange.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return c.json({ code: 'bad_request', message: '빠른 명령의 이름과 내용을 확인하세요.' } satisfies ApiError, 400)
    try {
      const { conn, quick } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await quick.change(conn, parsed.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  const rules = '/api/v1/hosts/:id/cleanup-rules'
  app.get(`${rules}/report`, async (c) => {
    c.header('Cache-Control', 'no-store')
    try {
      const { conn, cleanup } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await cleanup.report(conn))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.get(rules, async (c) => {
    try {
      const { conn, cleanup } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await cleanup.get(conn))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  for (const op of ['preview', 'save'] as const)
    app.post(`${rules}/${op}` as const, async (c) => {
      const parsed = CleanupDraft.safeParse(await c.req.json().catch(() => null))
      if (!parsed.success)
        return c.json({ code: 'bad_request', message: '정리 규칙을 확인하세요.' } satisfies ApiError, 400)
      try {
        const { conn, cleanup } = hosts.preferencesFor(c.req.param('id'))
        return c.json(await cleanup[op](conn, parsed.data))
      } catch (e) {
        const { status, body } = toApiError(e)
        return c.json(body, status)
      }
    })
  const agents = '/api/v1/hosts/:id/launch-preferences'
  app.get(`${agents}/chat-permissions`, async (c) => {
    c.header('Cache-Control', 'no-store')
    try {
      const { conn, launch } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await launch.chatPermissions(conn))
    } catch (e) {
      return c.json(
        { code: toApiError(e).body.code, message: '기기에서 새 채팅 권한을 읽지 못했습니다.' },
        toApiError(e).status,
      )
    }
  })
  app.patch(`${agents}/chat-permissions`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = ChangeChatPermission.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return c.json({ code: 'bad_request', message: '새 채팅 권한을 확인하세요.' } satisfies ApiError, 400)
    try {
      const { conn, launch } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await launch.changeChatPermission(conn, parsed.data))
    } catch (e) {
      return c.json({ code: toApiError(e).body.code, message: '새 채팅 권한을 다시 불러오세요.' }, toApiError(e).status)
    }
  })
  app.get(`${agents}/details/:agent`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const agent = LaunchAgent.safeParse(c.req.param('agent'))
    if (!agent.success)
      return c.json({ code: 'bad_request', message: '에이전트를 확인하세요.' } satisfies ApiError, 400)
    try {
      const { conn, launch } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await launch.details(conn, agent.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json({ code: body.code, message: '기기에서 실행 설정을 불러오지 못했습니다.' }, status)
    }
  })
  app.patch(`${agents}/details`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = LaunchDetailEdit.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return c.json({ code: 'bad_request', message: '실행 설정을 확인하세요.' } satisfies ApiError, 400)
    try {
      const { conn, launch } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await launch.changeDetails(conn, parsed.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json({ code: body.code, message: '기기에서 실행 설정을 확인하지 못했습니다. 다시 불러오세요.' }, status)
    }
  })
  app.get(agents, async (c) => {
    try {
      const { conn, launch } = hosts.preferencesFor(c.req.param('id'))
      const agent = LaunchAgent.optional().safeParse(c.req.query('agent'))
      if (!agent.success)
        return c.json({ code: 'bad_request', message: '에이전트를 확인하세요.' } satisfies ApiError, 400)
      c.header('Cache-Control', 'no-store')
      return c.json(await launch.get(conn, agent.data, c.req.query('refresh') === '1'))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.patch(agents, async (c) => {
    const parsed = LaunchEdit.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return c.json({ code: 'bad_request', message: '에이전트 설정을 확인하세요.' } satisfies ApiError, 400)
    try {
      const { conn, launch } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await launch.change(conn, parsed.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  const path = '/api/v1/hosts/:id/project-preferences'
  app.post(`${path}/visibility`, async (c) => {
    c.header('Cache-Control', 'no-store')
    try {
      const { id } = VisibilityQuery.parse(await c.req.json())
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.visibility(conn, id))
    } catch {
      return c.json({ code: 'bad_request', message: '표시 규칙을 읽을 수 없습니다.' }, 400)
    }
  })
  app.patch(`${path}/visibility`, async (c) => {
    c.header('Cache-Control', 'no-store')
    try {
      const edit = VisibilityEdit.parse(await c.req.json())
      const host = c.req.param('id')
      const { conn, projects } = hosts.preferencesFor(host)
      const saved = await projects.changeVisibility(conn, edit)
      hosts.emit('tree', host)
      return c.json(saved)
    } catch {
      return c.json({ code: 'bad_request', message: '경로와 표시 규칙을 확인하고 다시 불러오세요.' }, 400)
    }
  })
  app.post(`${path}/integrations`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const input = IntegrationQuery.safeParse(await c.req.json().catch(() => null))
    if (!input.success)
      return c.json({ code: 'bad_request', message: '프로젝트 연동 요청을 확인하세요.' } satisfies ApiError, 400)
    try {
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.integrations(conn, input.data))
    } catch {
      return c.json({ code: 'bad_request', message: '프로젝트 연동 정보를 읽을 수 없습니다.' } satisfies ApiError, 400)
    }
  })
  app.patch(`${path}/integrations`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const input = BindingEdit.safeParse(await c.req.json().catch(() => null))
    if (!input.success)
      return c.json({ code: 'bad_request', message: '프로젝트 연동 요청을 확인하세요.' } satisfies ApiError, 400)
    try {
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.changeBinding(conn, input.data))
    } catch {
      return c.json(
        {
          code: 'bad_request',
          message: '연결 정보를 확인할 수 없습니다. 기기에서 다시 불러오세요.',
        } satisfies ApiError,
        400,
      )
    }
  })
  app.post(`${path}/fork-sync`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const input = SyncProjectFork.safeParse(await c.req.json().catch(() => null))
    if (!input.success)
      return c.json({ code: 'bad_request', message: '프로젝트 연동 요청을 확인하세요.' } satisfies ApiError, 400)
    try {
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.syncFork(conn, input.data))
    } catch {
      return c.json(
        {
          code: 'bad_request',
          message: '동기화 결과를 확인할 수 없습니다. 원격 브랜치를 확인하세요.',
        } satisfies ApiError,
        400,
      )
    }
  })
  // 스크립트 원문은 프로젝트 목록과 분리하고 사용자가 편집기를 연 경우에만 요청한다.
  app.post(`${path}/setup-preview`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = SetupQuery.safeParse(await c.req.json().catch(() => null))
    if (!q.success)
      return c.json({ code: 'bad_request', message: '프로젝트와 기준 브랜치를 선택하세요.' } satisfies ApiError, 400)
    try {
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.setupPreview(conn, q.data))
    } catch {
      return c.json({ code: 'bad_request', message: '준비 명령을 확인하지 못했습니다.' } satisfies ApiError, 400)
    }
  })
  app.post(`${path}/hooks`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = ReadHooks.safeParse(await c.req.json().catch(() => null))
    if (!q.success) return c.json({ code: 'bad_request', message: '프로젝트를 선택하세요.' } satisfies ApiError, 400)
    try {
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.hooks(conn, q.data.id))
    } catch {
      return c.json({ code: 'bad_request', message: '프로젝트 훅을 읽을 수 없습니다.' } satisfies ApiError, 400)
    }
  })
  app.patch(`${path}/hooks`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = EditHooks.safeParse(await c.req.json().catch(() => null))
    if (!q.success)
      return c.json({ code: 'bad_request', message: '훅 설정과 저장 확인을 점검하세요.' } satisfies ApiError, 400)
    try {
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.changeHooks(conn, q.data))
    } catch {
      return c.json(
        { code: 'bad_request', message: '저장 결과를 확인할 수 없습니다. 다시 불러오세요.' } satisfies ApiError,
        400,
      )
    }
  })
  app.get(`${path}/git-defaults`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = GitDefaultsQuery.safeParse(c.req.query())
    if (!q.success) return c.json({ code: 'bad_request', message: 'Git 작업을 확인하세요.' } satisfies ApiError, 400)
    try {
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.gitDefaults(conn, q.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.get(`${path}/action`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = ProjectActionQuery.safeParse(c.req.query())
    if (!q.success)
      return c.json({ code: 'bad_request', message: '프로젝트와 작업을 확인하세요.' } satisfies ApiError, 400)
    try {
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.action(conn, q.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.post(`${path}/action/models`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = ActionCatalogQuery.safeParse(await c.req.json().catch(() => null))
    if (!q.success)
      return c.json({ code: 'bad_request', message: '프로젝트와 에이전트를 확인하세요.' } satisfies ApiError, 400)
    try {
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.actionCatalog(conn, q.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.patch(`${path}/action`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const edit = ProjectActionEdit.safeParse(await c.req.json().catch(() => null))
    if (!edit.success)
      return c.json({ code: 'bad_request', message: '작업 설정과 저장 확인을 점검하세요.' } satisfies ApiError, 400)
    try {
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.changeAction(conn, edit.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.get(path, async (c) => {
    try {
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.list(conn))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.patch(path, async (c) => {
    const parsed = ProjectChange.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return c.json(
        { code: 'bad_request', message: '프로젝트 설정을 한 번에 하나씩 변경하세요.' } satisfies ApiError,
        400,
      )
    try {
      const { conn, projects } = hosts.preferencesFor(c.req.param('id'))
      const saved = await projects.change(conn, parsed.data)
      if (
        parsed.data.updates.repoIcon !== undefined ||
        parsed.data.updates.displayName !== undefined ||
        parsed.data.updates.badgeColor !== undefined ||
        parsed.data.updates.externalWorktreeVisibility !== undefined ||
        parsed.data.updates.agentWorktreeVisibility !== undefined
      )
        hosts.emit('tree', c.req.param('id'))
      return c.json(saved)
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })

  app.get('/api/v1/hosts/:id/preferences', async (c) => {
    try {
      const { conn, preferences } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await preferences.get(conn))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.patch('/api/v1/hosts/:id/preferences', async (c) => {
    const body = HostPreferenceChange.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: '기기 설정을 한 번에 하나씩 변경하세요.' } satisfies ApiError, 400)
    try {
      const { conn, preferences } = hosts.preferencesFor(c.req.param('id'))
      const saved = await preferences.patch(conn, body.data)
      if (body.data.externalTrees !== undefined) hosts.emit('tree', c.req.param('id'))
      return c.json(saved)
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
}
