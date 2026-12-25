import { VisibilityQuery, VisibilityEdit } from '@pitter/protocol'
import {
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
  type ApiError,
} from '@pitter/protocol'
import type { Hono } from 'hono'
import type { HostsService } from './hosts-service.js'
import { toApiError } from '../shared/http.js'
export function mountProjectSettingsRoutes(app: Hono, hosts: HostsService) {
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
}
