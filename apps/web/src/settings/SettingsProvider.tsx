import {
  DEFAULT_SETTINGS,
  mergeSettings,
  type HostSummary,
  type HostUsage,
  type PitterSettings,
  type SettingsPatch,
} from '@pitter/protocol'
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
import type { PitterClient } from '../api/client.js'
import type { NoticeTone } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { decodeFonts, pickFonts, routeFontPatch, storeFonts, useDeviceFonts } from './device-fonts.js'
import { applyAppearance, clampPercent } from './appearance.js'
import { firstSettings, rememberLook } from './look.js'

export const USAGE_POLL_MS = 60_000

type Value = {
  localFonts: boolean
  setLocalFonts(on: boolean): void
  settings: PitterSettings
  /** 실제로 라이트로 그리는가(System이면 OS 설정을 따른다). */
  light: boolean
  /** 서버에서 설정을 읽었는가(읽기 전에는 지난번의 색과 기본값). */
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
  localFonts: false,
  setLocalFonts: () => undefined,
  settings: DEFAULT_SETTINGS,
  light: false,
  loaded: false,
  patch: async () => undefined,
  usage: {},
  refreshUsage: () => undefined,
  refreshing: false,
})

export const usePitterSettings = () => useContext(Ctx)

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
  client: PitterClient
  hosts: HostSummary[]
  notify(e: unknown, tone?: NoticeTone): void
  children: ReactNode
}) {
  const { t } = useI18n()
  const [shared, setSettings] = useState<PitterSettings>(firstSettings)
  const rawFonts = useDeviceFonts()
  const fonts = useMemo(() => decodeFonts(rawFonts), [rawFonts])
  const settings = useMemo(() => (fonts ? { ...shared, ...fonts } : shared), [shared, fonts])
  const [loaded, setLoaded] = useState(false)
  const [usage, setUsage] = useState<Record<string, HostUsage | Error>>({})
  const [usageUpdatedAt, setUpdatedAt] = useState<number>()
  const [refreshing, setRefreshing] = useState(false)
  const notifyRef = useRef(notify)
  useEffect(() => {
    notifyRef.current = notify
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

  useEffect(() => {
    if (loaded) rememberLook(shared)
  }, [loaded, shared])

  // 겹친 저장: 마지막 요청의 응답만 화면에 건다. 실패하면 서버 값을 다시 읽어 맞춘다(다른 저장은 이미 반영됐을 수 있다).
  const patchSeq = useRef(0)
  const patch = useCallback(
    async (p: SettingsPatch) => {
      try {
        p = routeFontPatch(p)
      } catch {
        notifyRef.current(new Error(t('settings.fontStorageError')))
        return
      }
      if (!Object.keys(p).length) return
      const mine = ++patchSeq.current
      setSettings((prev) => mergeSettings(prev, p))
      try {
        const saved = await client.settings.patch(p)
        if (mine === patchSeq.current) setSettings(mergeSettings(DEFAULT_SETTINGS, saved))
      } catch (e) {
        notifyRef.current(new Error(t('settings.saveFailed', { message: e instanceof Error ? e.message : String(e) })))
        try {
          const fresh = await client.settings.get()
          setSettings(mergeSettings(DEFAULT_SETTINGS, fresh))
        } catch {
          // 다시 읽지 못하면 다음 저장·새로고침 때 맞춰진다.
        }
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
            'warn',
          )
        }
      }
    }
  }, [usage, loaded, settings.usage.alert80, names, t])

  const value = useMemo<Value>(
    () => ({
      settings,
      localFonts: !!fonts,
      setLocalFonts(on) {
        try {
          storeFonts(on ? pickFonts(settings) : null)
        } catch {
          notifyRef.current(new Error(t('settings.fontStorageError')))
        }
      },
      light: settings.theme === 'light' || (settings.theme === 'system' && prefersLight),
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
    [settings, fonts, t, prefersLight, loaded, patch, usage, load, usageUpdatedAt, refreshing],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
