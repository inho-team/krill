import { DEFAULT_SETTINGS, mergeSettings, SettingsPatch, type ApiError, type PitterSettings } from '@pitter/protocol'
import type { Hono } from 'hono'
import type { HostsService } from './hosts-service.js'
import { toApiError } from '../shared/http.js'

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
export function mountSettingsRoutes(app: Hono, hosts: HostsService, store: SettingsStore): void {
  app.get('/api/v1/settings', (c) => c.json(readSettings(store)))
  app.patch('/api/v1/settings', async (c) => {
    const body = SettingsPatch.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ code: 'bad_request', message: '설정 형식이 맞지 않다.' } satisfies ApiError, 400)
    const next = mergeSettings(readSettings(store), body.data)
    store.setSetting(KEY, next)
    return c.json(next)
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
