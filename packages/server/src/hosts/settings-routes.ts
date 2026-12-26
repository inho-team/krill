import { mountProjectSettingsRoutes } from './project-settings-routes.js'
import { HistoryQuery, SpeechChange } from '@pitter/protocol'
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
  ShellChoice,
  HostPreferenceChange,
  LOCAL_PREFERENCES,
  mergeSettings,
  readStoredSettings,
  SettingsPatch,
  type ApiError,
  type PitterSettings,
} from '@pitter/protocol'
import type { Hono } from 'hono'
import type { HostsService } from './hosts-service.js'
import { toApiError } from '../shared/http.js'

export type SettingsStore = {
  getSetting<T>(key: string, fallback: T): T
  setSetting(key: string, value: unknown): void
}

const KEY = 'pitter.settings'

/** Saved settings (merged with the defaults, even in the old format). */
export function readSettings(store: SettingsStore): PitterSettings {
  return readStoredSettings(store.getSetting<unknown>(KEY, null))
}

/** Settings and engine usage per device. Phones use the same routes (mobile settings screen). */
export function mountSettingsRoutes(
  app: Hono,
  hosts: HostsService,
  store: SettingsStore,
  suggestions?: (enabled: boolean) => void,
  phoneClient = false,
): void {
  app.get('/api/v1/settings', (c) => c.json(readSettings(store)))
  app.patch('/api/v1/settings', async (c) => {
    const body = SettingsPatch.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json(
        { code: 'bad_request', message: 'The settings are not in the right format.' } satisfies ApiError,
        400,
      )
    if (phoneClient && LOCAL_PREFERENCES.some((k) => k in body.data))
      return c.json(
        { code: 'bad_request', message: 'This setting can be changed only in Pitter on the Mac.' } satisfies ApiError,
        400,
      )
    const next = mergeSettings(readSettings(store), body.data)
    store.setSetting(KEY, next)
    if (body.data.nativeChatPromptSuggestions !== undefined) suggestions?.(next.nativeChatPromptSuggestions)
    return c.json(next)
  })
  // The URL and query string are kept out of request path and error records.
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

// Not registered on the external listener. It changes global settings of a connected device.
export function mountHostPreferenceRoutes(app: Hono, hosts: HostsService) {
  app.post('/api/v1/hosts/:id/usage/history', async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = HistoryQuery.safeParse(await c.req.json().catch(() => null))
    if (!q.success) return c.json({ code: 'bad_request', message: 'Check the usage query.' }, 400)
    try {
      const { conn, usage } = hosts.usageFor(c.req.param('id'))
      return c.json(await usage.history(conn, q.data))
    } catch {
      return c.json({ code: 'unavailable', message: 'Could not read usage from the device.' }, 502)
    }
  })
  app.patch('/api/v1/hosts/:id/speech/settings', async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = SpeechChange.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ code: 'bad_request', message: 'The dictation settings are not valid.' }, 400)
    try {
      const { conn, speech } = hosts.speechFor(c.req.param('id'))
      return c.json(await speech.manage(conn, parsed.data, c.req.query('lang') === 'en' ? 'en' : 'ko'))
    } catch {
      // A key verification failure may contain the raw key.
      return c.json({ code: 'unavailable', message: 'Could not process the dictation settings.' }, 502)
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
        return c.json(
          { code: 'bad_request', message: 'This shell is not available on this device.' } satisfies ApiError,
          400,
        )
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
    if (!page.success) return c.json({ code: 'bad_request', message: 'This screen is not supported.' }, 400)
    try {
      const { conn, tools } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await tools.get(conn, page.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json({ ...body, message: 'Could not get the list from the device.' }, status)
    }
  })
  app.patch(toolsPath, async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = ToolChange.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return c.json({ code: 'bad_request', message: 'Check the item and the change.' } satisfies ApiError, 400)
    try {
      const { conn, tools } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await tools.change(conn, parsed.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json({ ...body, message: 'Check the permissions and the latest state in Orca.' }, status)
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
      return c.json(
        { code: 'bad_request', message: 'Check the name and content of the quick command.' } satisfies ApiError,
        400,
      )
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
        return c.json({ code: 'bad_request', message: 'Check the cleanup rules.' } satisfies ApiError, 400)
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
        { code: toApiError(e).body.code, message: 'Could not read the new chat permissions from the device.' },
        toApiError(e).status,
      )
    }
  })
  app.patch(`${agents}/chat-permissions`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = ChangeChatPermission.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return c.json({ code: 'bad_request', message: 'Check the new chat permissions.' } satisfies ApiError, 400)
    try {
      const { conn, launch } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await launch.changeChatPermission(conn, parsed.data))
    } catch (e) {
      return c.json(
        { code: toApiError(e).body.code, message: 'Load the new chat permissions again.' },
        toApiError(e).status,
      )
    }
  })
  app.get(`${agents}/details/:agent`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const agent = LaunchAgent.safeParse(c.req.param('agent'))
    if (!agent.success) return c.json({ code: 'bad_request', message: 'Check the agent.' } satisfies ApiError, 400)
    try {
      const { conn, launch } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await launch.details(conn, agent.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json({ code: body.code, message: 'Could not load the launch settings from the device.' }, status)
    }
  })
  app.patch(`${agents}/details`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = LaunchDetailEdit.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return c.json({ code: 'bad_request', message: 'Check the launch settings.' } satisfies ApiError, 400)
    try {
      const { conn, launch } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await launch.changeDetails(conn, parsed.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(
        { code: body.code, message: 'Could not confirm the launch settings on the device. Load them again.' },
        status,
      )
    }
  })
  app.get(agents, async (c) => {
    try {
      const { conn, launch } = hosts.preferencesFor(c.req.param('id'))
      const agent = LaunchAgent.optional().safeParse(c.req.query('agent'))
      if (!agent.success) return c.json({ code: 'bad_request', message: 'Check the agent.' } satisfies ApiError, 400)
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
      return c.json({ code: 'bad_request', message: 'Check the agent settings.' } satisfies ApiError, 400)
    try {
      const { conn, launch } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await launch.change(conn, parsed.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  mountProjectSettingsRoutes(app, hosts)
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
      return c.json({ code: 'bad_request', message: 'Change device settings one at a time.' } satisfies ApiError, 400)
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
