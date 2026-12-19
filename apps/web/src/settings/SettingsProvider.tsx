import {
  DEFAULT_SETTINGS,
  mergeSettings,
  type HostSummary,
  type HostUsage,
  type KrillSettings,
  type SettingsPatch,
} from '@krill/protocol'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { KrillClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { applyAppearance, clampPercent } from './appearance.js'

export const USAGE_POLL_MS = 60_000

type Value = {
  settings: KrillSettings
  /** 서버에서 설정을 읽었는가(읽기 전에는 기본값). */
  loaded: boolean
  /** 바로 반영하고, 저장에 실패하면 되돌린 뒤 알린다. */
  patch(p: SettingsPatch): Promise<void>
  /** 연결된 기기별 사용량. 못 읽은 기기는 Error. */
  usage: Record<string, HostUsage | Error>
  refreshUsage(): void
  usageUpdatedAt?: number
  refreshing: boolean
}

const Ctx = createContext<Value>({
  settings: DEFAULT_SETTINGS,
  loaded: false,
  patch: async () => undefined,
  usage: {},
  refreshUsage: () => undefined,
  refreshing: false,
})

export const useKrillSettings = () => useContext(Ctx)

const LIGHT_QUERY = '(prefers-color-scheme: light)'
function usePrefersLight(): boolean {
  return useSyncExternalStore(
    (cb) => {
      if (typeof matchMedia !== 'function') return () => undefined
      const m = matchMedia(LIGHT_QUERY)
      m.addEventListener('change', cb)
      return () => m.removeEventListener('change', cb)
    },
    () => typeof matchMedia === 'function' && matchMedia(LIGHT_QUERY).matches,
  )
}

/** 설정과 엔진 사용량을 화면 전체에 준다. 테마·강조색은 html에 건다. */
export function SettingsProvider({
  client,
  hosts,
  notify,
  children,
}: {
  client: KrillClient
  hosts: HostSummary[]
  notify(e: unknown): void
  children: ReactNode
}) {
  const { t } = useI18n()
  const [settings, setSettings] = useState<KrillSettings>(DEFAULT_SETTINGS)
  const [loaded, setLoaded] = useState(false)
  const [usage, setUsage] = useState<Record<string, HostUsage | Error>>({})
  const [usageUpdatedAt, setUpdatedAt] = useState<number>()
  const [refreshing, setRefreshing] = useState(false)
  const current = useRef(settings)
  const notifyRef = useRef(notify)
  useEffect(() => {
    notifyRef.current = notify
    current.current = settings
  })

  useEffect(() => {
    let live = true
    client.settings
      .get()
      .then((s) => {
        if (!live) return
        setSettings(mergeSettings(DEFAULT_SETTINGS, s))
        setLoaded(true)
      })
      .catch((e: unknown) => live && notifyRef.current(e))
    return () => {
      live = false
    }
  }, [client])

  const prefersLight = usePrefersLight()
  useEffect(() => applyAppearance(document.documentElement, settings, prefersLight), [settings, prefersLight])

  const patch = useCallback(
    async (p: SettingsPatch) => {
      const before = current.current
      setSettings(mergeSettings(before, p))
      try {
        setSettings(await client.settings.patch(p))
      } catch (e) {
        setSettings(before)
        notifyRef.current(new Error(t('settings.saveFailed', { message: e instanceof Error ? e.message : String(e) })))
      }
    },
    [client, t],
  )

  // 연결된 기기만 묻는다. 한 기기가 실패해도 다른 기기 값은 그대로 둔다.
  const ids = hosts
    .filter((h) => h.state === 'connected')
    .map((h) => h.id)
    .join('\n')
  const round = useRef(0)
  const load = useCallback(
    (refresh: boolean) => {
      const list = ids ? ids.split('\n') : []
      const mine = ++round.current
      void Promise.all(
        list.map((id) =>
          client.usage(id, refresh).then(
            (u): [string, HostUsage | Error] => [id, u],
            (e: unknown): [string, HostUsage | Error] => [id, e instanceof Error ? e : new Error(String(e))],
          ),
        ),
      ).then((pairs) => {
        if (mine !== round.current) return
        setUsage(Object.fromEntries(pairs))
        setUpdatedAt(Date.now())
        setRefreshing(false)
      })
    },
    [client, ids],
  )
  useEffect(() => {
    load(false)
    const timer = setInterval(() => {
      if (!document.hidden) load(false)
    }, USAGE_POLL_MS)
    return () => clearInterval(timer)
  }, [load])

  // 80% 알림: (기기, 엔진, 창)이 80% 이상이 될 때 한 번. 내려가면 다시 알릴 수 있다.
  const alerted = useRef(new Set<string>())
  const names = useMemo(() => Object.fromEntries(hosts.map((h) => [h.id, h.name])), [hosts])
  useEffect(() => {
    if (!loaded || !settings.usage.alert80) return
    for (const [hostId, u] of Object.entries(usage)) {
      if (u instanceof Error) continue
      for (const e of u.engines) {
        for (const w of e.windows) {
          const key = `${hostId}/${e.engine}/${w.kind}`
          if (w.usedPercent < 80) {
            alerted.current.delete(key)
            continue
          }
          if (alerted.current.has(key)) continue
          alerted.current.add(key)
          notifyRef.current(
            new Error(
              t('usage.alert', {
                engine: t(`engine.${e.engine}`),
                host: names[hostId] ?? hostId,
                window: t(`usage.window.${w.kind}`),
                pct: clampPercent(w.usedPercent),
              }),
            ),
          )
        }
      }
    }
  }, [usage, loaded, settings.usage.alert80, names, t])

  const value = useMemo<Value>(
    () => ({
      settings,
      loaded,
      patch,
      usage,
      refreshUsage: () => {
        setRefreshing(true)
        load(true)
      },
      ...(usageUpdatedAt ? { usageUpdatedAt } : {}),
      refreshing,
    }),
    [settings, loaded, patch, usage, load, usageUpdatedAt, refreshing],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
