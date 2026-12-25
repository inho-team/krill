import { mountChannels, type ChannelService } from '../channels/channels.js'
import { mountBotTools, type BotTools } from '../channels/bot-tools.js'
import { mountCalendar, type CalendarService } from '../schedule/calendar.js'
import { mountSchedule } from '../schedule/schedule.js'
import { calendarTrigger, AddHostRequest, type ApiError } from '@pitter/protocol'
import { Hono, type Context } from 'hono'
import { mountDeviceRoutes } from '../devices/device-routes.js'
import type { DeviceService } from '../devices/devices.js'
import { mountWorktreeFileRoutes } from '../git/file-routes.js'
import { mountGitRoutes } from '../git/git-routes.js'
import { mountHostPreferenceRoutes, mountSettingsRoutes, type SettingsStore } from '../hosts/settings-routes.js'
import type { TeamsService } from '../teams/teams.js'
import { mountTeamsRoutes } from '../teams/teams-routes.js'
import { mountWorkflowRoutes } from '../workflows/workflow-routes.js'
import type { TicketsService } from '../teams/tickets.js'
import type { WorkflowsService } from '../workflows/workflows.js'
import type { WorkflowRunner } from '../workflows/workflow-routes.js'
import { type HostsService } from '../hosts/hosts-service.js'
import { mountFileRoutes, type HeldFiles } from '../agents/agent-files.js'
import { mountSpeechRoutes } from '../agents/speech-routes.js'
import { mountVisualRoutes, type ReadImage } from '../agents/visual-routes.js'
import { toApiError, cookieValue, sameToken } from '../shared/http.js'
import { mountVideoFileRoute, mountVideoRoutes } from '../video/video-routes.js'
import type { VideoService } from '../video/video.js'
import { mountSceneRoutes } from '../scenes/scene-routes.js'
import type { SceneService } from '../scenes/scenes.js'
import { mountKnowledgeFileRoute, mountKnowledgeRoutes } from '../knowledge/knowledge-routes.js'
import type { KnowledgeService } from '../knowledge/knowledge.js'
import { mountTerminalFileRoutes } from '../terminals/terminal-files.js'

function tokenFrom(header: string | undefined, cookie: string | undefined): string | undefined {
  if (header?.startsWith('Bearer ')) return header.slice(7)
  return cookieValue(cookie, 'pitter_session')
}

/** 로컬 창: Bearer 또는 pitter_session 쿠키의 세션 토큰. */
export const sessionTokenApiAuth = (token: string) => (c: Context) =>
  sameToken(tokenFrom(c.req.header('authorization'), c.req.header('cookie')), token)

export type ApiOptions = {
  calendar?: CalendarService
  /** /api/* 요청을 받아도 되는가. */
  auth: (c: Context) => boolean
  /** 인증 앞에 둘 경로(외부의 기기 등록). */
  before?: (app: Hono) => void
  /** 설정 저장소(SQLite settings). */
  store: SettingsStore
  /** 채팅에 붙일 파일을 잠시 맡는 곳. */
  files: HeldFiles
  /** 팀·팀원. */
  teams: TeamsService
  /** 티켓. */
  tickets: TicketsService
  /** 워크플로우와 실행기. */
  workflows: WorkflowsService
  channels?: ChannelService
  /** 봇이 만든 도구. */
  botTools?: BotTools
  /** 폰에서 관리 잠금을 풀었는가. 봇 도구와 지식이 쓴다. 맥 창에서는 없고 막지 않는다. */
  unlocked?: (c: Context) => boolean
  runner: WorkflowRunner
  /** 채팅 메시지에 붙인 그림. */
  suggestions?: ((enabled: boolean) => void) | undefined
  chatImage: ReadImage
  /** 영상 엔진. */
  video?: VideoService
  /** 3D 장면. */
  scenes?: SceneService
  /** 지식. */
  knowledge?: KnowledgeService
  /** 기기 칸(시뮬레이터·에뮬레이터). */
  devices?: DeviceService
  /** 폰(외부 리스너)에서 온 요청이다. 기기 화면을 폰 크기로 연다. */
  phoneClient?: boolean
}

/** 기기를 더하고 지운다. 관리 기능이라 폰에서는 잠금을 풀어야 한다. */
export function mountHostAdminRoutes(app: Hono, hosts: HostsService, log: (line: string) => void): void {
  app.post('/api/v1/hosts', async (c) => {
    const body = AddHostRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: '이름과 페어링 코드가 필요하다.' } satisfies ApiError, 400)
    try {
      return c.json(await hosts.addFromCode(body.data.name, body.data.pairingCode))
    } catch (e) {
      // 페어링 실패 이유만 남긴다. 코드는 로그·응답에 넣지 않는다.
      const reason = (e instanceof Error ? e.message : String(e)).replaceAll(body.data.pairingCode, '<code>')
      log(`페어링 실패: ${reason}`)
      return c.json({ code: 'pairing_failed', message: reason } satisfies ApiError, 400)
    }
  })
  app.post('/api/v1/hosts/local', async (c) => {
    const name = ((await c.req.json().catch(() => ({}))) as { name?: string }).name?.trim() || 'This Mac'
    try {
      return c.json(await hosts.addLocal(name))
    } catch (e) {
      log(`이 컴퓨터 연결 실패: ${(e as Error).message}`)
      return c.json({ code: 'pairing_failed', message: (e as Error).message } satisfies ApiError, 400)
    }
  })
  app.delete('/api/v1/hosts/:id', (c) => {
    try {
      hosts.remove(c.req.param('id'))
      return c.json({
        ok: true,
        note: 'orca 쪽 페어링은 그 기기에서 `orca pair devices`·`orca pair revoke <id>`로 해제한다.',
      })
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
}

export function createApi(hosts: HostsService, opts: ApiOptions): Hono {
  const app = new Hono()
  opts.before?.(app)
  // 산출물 주소는 토큰이 곧 인증이라 인증 미들웨어 밖에 둔다.
  if (opts.video) mountVideoFileRoute(app, opts.video)
  if (opts.knowledge) mountKnowledgeFileRoute(app, opts.knowledge)
  app.use('/api/*', async (c, next) => {
    if (!opts.auth(c)) return c.json({ code: 'unauthorized', message: '인증이 필요하다.' } satisfies ApiError, 401)
    await next()
  })
  app.get('/api/v1/hosts', (c) => c.json(hosts.summaries()))
  app.get('/api/v1/hosts/:id/tree', async (c) => {
    try {
      return c.json(await hosts.tree(c.req.param('id')))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  mountGitRoutes(app, hosts)
  mountWorktreeFileRoutes(app, hosts)
  mountTerminalFileRoutes(app, hosts)
  mountVisualRoutes(app, hosts, opts.chatImage)
  mountSpeechRoutes(app, hosts)
  mountFileRoutes(app, opts.files)
  if (opts.devices) mountDeviceRoutes(app, opts.devices, { phoneClient: opts.phoneClient === true })
  mountCalendar(app, opts.calendar, !!opts.phoneClient)
  mountSchedule(
    app,
    opts.store,
    (id) => opts.tickets.snapshot().tickets.some((t) => t.id === id),
    (id, ticketId, time) =>
      opts.workflows
        .list()
        .some(
          (w) => w.id === id && !!calendarTrigger(w, ticketId, time) && (!ticketId || !!opts.tickets.find(ticketId)),
        ),
    (id) =>
      id.startsWith('team:')
        ? opts.teams.snapshot().teams.some((t) => t.id === id.slice(5) && t.leadId && t.memberIds.includes(t.leadId))
        : opts.teams.snapshot().members.some((m) => m.id === id),
  )
  mountSettingsRoutes(app, hosts, opts.store, opts.suggestions, opts.phoneClient)
  if (!opts.phoneClient) mountHostPreferenceRoutes(app, hosts)
  if (opts.channels) mountChannels(app, opts.channels)
  if (opts.botTools) mountBotTools(app, opts.botTools, opts.unlocked)
  mountTeamsRoutes(app, opts.teams, opts.tickets)
  mountWorkflowRoutes(app, opts.workflows, opts.runner)
  if (opts.video) mountVideoRoutes(app, opts.video)
  if (opts.scenes) mountSceneRoutes(app, opts.scenes)
  if (opts.knowledge) mountKnowledgeRoutes(app, opts.knowledge, opts.unlocked)
  return app
}
