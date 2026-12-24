import {
  BROWSER_IDENTITIES,
  BROWSER_SEARCHES,
  BROWSER_VIEWS,
  BROWSER_SEARCH_NAMES,
  BROWSER_ZOOMS,
  DEFAULT_PROFILE,
  type BrowserAct,
  type BrowserDownload,
  type BrowserIdentity,
  type BrowserPage,
  type BrowserPrefs,
  type BrowserPrefsPatch,
  type BrowserProfile,
  type BrowserSearch,
  type BrowserViewId,
} from '@pitter/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon, DotsIcon, DownloadIcon, FileIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import { BarButton } from './AddressBar.js'
import './browser.css'
import { ProfileOptions } from './ProfilesDialog.js'

/** 단추 아래로 열리는 창. 바깥이나 Esc로 닫힌다. */
export function Popup(p: { button: ReactNode; open: boolean; onClose(): void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const close = useRef(p.onClose)
  useEffect(() => {
    close.current = p.onClose
  })
  useEffect(() => {
    if (!p.open) return
    const outside = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) close.current()
    }
    // 브라우저 페이지를 누르면 Pitter 화면은 초점만 잃는다.
    const away = () => close.current()
    window.addEventListener('mousedown', outside)
    window.addEventListener('blur', away)
    return () => {
      window.removeEventListener('mousedown', outside)
      window.removeEventListener('blur', away)
    }
  }, [p.open])
  return (
    <div ref={root} className="browser-pop">
      {p.button}
      {p.open && <Escapable onClose={p.onClose}>{p.children}</Escapable>}
    </div>
  )
}
function Escapable({ onClose, children }: { onClose(): void; children: ReactNode }) {
  useEscape(onClose)
  return children
}

/** 주소 줄 끝의 ⋯ 메뉴. 항목은 orca의 브라우저 메뉴를 따른다. */
export function BrowserMenu(p: {
  page: BrowserPage
  search: BrowserSearch
  act(a: BrowserAct): void
  onFind(): void
  onHistory(): void
  /** 다른 기기에서 연 localhost를 이 컴퓨터에서 연다. */
  onHere?(): void
  prefs: BrowserPrefs
  onPrefs(p: BrowserPrefsPatch): void
  onSettings(): void
  profiles: BrowserProfile[]
  onProfile(id: string): void
  /** 프로필 관리 창을 연다. */
  onProfiles(): void
  /** 다른 브라우저에서 가져오는 창을 연다. */
  onImport(): void
  /** 저장한 비밀번호 창을 연다. 맥 앱에만 있다. */
  onPasswords?(): void
  /** 확장 프로그램 창을 연다. 맥 앱에만 있다. */
  onExtensions?(): void
  onSearch(engine: BrowserSearch): void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const { page, act, prefs } = p
  const web = /^https?:/.test(page.url)
  /** 한 번 더 눌러야 지운다. */
  const [sure, setSure] = useState(false)
  /** 옮기기로 고른 프로필. 페이지를 다시 열어야 해서 한 번 더 묻는다. */
  const [moving, setMoving] = useState<string>()
  const mac = navigator.platform.startsWith('Mac')
  const key = (k: string, shift = false) => (mac ? `${shift ? '⇧' : ''}⌘${k}` : `Ctrl+${shift ? 'Shift+' : ''}${k}`)
  const item = (label: string, run: () => void, hint?: string, disabled = false) => (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={() => {
        setOpen(false)
        setMoving(undefined)
        run()
      }}
    >
      {label}
      {hint && <kbd>{hint}</kbd>}
    </button>
  )
  return (
    <Popup
      open={open}
      onClose={() => {
        setOpen(false)
        setSure(false)
        setMoving(undefined)
      }}
      button={
        <BarButton label={t('browser.menu')} disabled={false} pressed={open} onClick={() => setOpen(!open)}>
          <DotsIcon size={15} />
        </BarButton>
      }
    >
      <div role="menu" aria-label={t('browser.menu')} className="browser-menu">
        {item(t('browser.find'), p.onFind, key('F'))}
        <div className="row" role="group" aria-label={t('browser.zoom')}>
          <span>{t('browser.zoom')}</span>
          <BarButton label={t('browser.zoomOut')} disabled={false} onClick={() => act({ do: 'zoom', to: 'out' })}>
            −
          </BarButton>
          <button
            type="button"
            className="zoom"
            title={t('browser.zoomReset')}
            onClick={() => act({ do: 'zoom', to: 'reset' })}
          >
            {page.zoom ?? 100}%
          </button>
          <BarButton label={t('browser.zoomIn')} disabled={false} onClick={() => act({ do: 'zoom', to: 'in' })}>
            +
          </BarButton>
        </div>
        <label className="row">
          <span>{t('browser.view')}</span>
          <select
            value={page.view ?? ''}
            onChange={(e) => act({ do: 'view', id: (e.target.value || null) as BrowserViewId | null })}
          >
            <option value="">{t('browser.viewDefault')}</option>
            {BROWSER_VIEWS.map((v) => (
              <option key={v.id} value={v.id}>
                {t(`browser.view.${v.id}`)} {v.width} × {v.height}
              </option>
            ))}
          </select>
        </label>
        <label className="row">
          <span>{t('browser.scheme')}</span>
          <select
            value={page.scheme ?? ''}
            onChange={(e) => act({ do: 'scheme', to: (e.target.value || null) as 'light' | 'dark' | null })}
          >
            <option value="">{t('browser.schemeSystem')}</option>
            <option value="light">{t('browser.schemeLight')}</option>
            <option value="dark">{t('browser.schemeDark')}</option>
          </select>
        </label>
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={page.fit === true}
          disabled={!web}
          onClick={() => act({ do: 'fit', on: !page.fit })}
        >
          {t('browser.fit')}
        </button>
        <hr />
        {item(t('browser.hardReload'), () => act({ do: 'hardReload' }))}
        {item(t('browser.devtools'), () => act({ do: 'devtools' }), mac ? '⌥⌘I' : undefined)}
        {item(t('browser.external'), () => act({ do: 'external' }), undefined, !web)}
        {p.onHere && item(t('browser.viaHere'), p.onHere)}
        {item(t('browser.print'), () => act({ do: 'print' }), undefined, !web && !page.doc)}
        <hr />
        <label className="row">
          <span>{t('browser.profile')}</span>
          <select
            disabled={!!page.doc}
            value={moving ?? page.profile ?? DEFAULT_PROFILE}
            onChange={(e) => {
              const to = e.target.value
              // 빈 탭은 잃을 것이 없다.
              if (web && to !== (page.profile ?? DEFAULT_PROFILE)) return setMoving(to)
              setMoving(undefined)
              if (!web) p.onProfile(to)
            }}
          >
            <ProfileOptions profiles={p.profiles} />
          </select>
        </label>
        {moving && (
          <div className="note" role="alert">
            {t('browser.profileMove')}
            {item(t('browser.profileMoveDo'), () => p.onProfile(moving))}
          </div>
        )}
        {item(t('browser.profilesManage'), p.onProfiles)}
        {p.onPasswords && item(t('passwords.manage'), p.onPasswords)}
        {p.onExtensions && item(t('extensions.manage'), p.onExtensions)}
        {item(t('browser.importOpen'), p.onImport)}
        {item(t('browser.permissions'), p.onSettings)}
        <button
          type="button"
          role="menuitem"
          disabled={!web}
          onClick={() => {
            if (!sure) return setSure(true)
            setSure(false)
            setOpen(false)
            act({ do: 'forgetSite' })
          }}
        >
          {t(sure ? 'browser.forgetSiteSure' : 'browser.forgetSite')}
        </button>
        <hr />
        {item(t('browser.history'), p.onHistory, key(mac ? 'Y' : 'H'))}
        <label className="row">
          <span>{t('browser.search')}</span>
          <select value={p.search} onChange={(e) => p.onSearch(e.target.value as BrowserSearch)}>
            {BROWSER_SEARCHES.map((s) => (
              <option key={s} value={s}>
                {BROWSER_SEARCH_NAMES[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="row">
          <span>{t('browser.baseZoom')}</span>
          <select value={prefs.zoom} onChange={(e) => p.onPrefs({ zoom: Number(e.target.value) })}>
            {BROWSER_ZOOMS.map((z) => (
              <option key={z} value={z}>
                {z}%
              </option>
            ))}
          </select>
        </label>
        <label className="row">
          <span>{t('browser.identity')}</span>
          <select value={prefs.identity} onChange={(e) => p.onPrefs({ identity: e.target.value as BrowserIdentity })}>
            {BROWSER_IDENTITIES.map((i) => (
              <option key={i} value={i}>
                {t(`browser.identity.${i}`)}
              </option>
            ))}
          </select>
        </label>
        {prefs.home
          ? item(t('browser.homeClear'), () => p.onPrefs({ home: '' }))
          : item(t('browser.homeSet'), () => p.onPrefs({ home: page.url }), undefined, !web)}
      </div>
    </Popup>
  )
}

const size = (n: number) =>
  n < 1e6
    ? `${Math.max(n ? 1 : 0, Math.round(n / 1e3))} KB`
    : n < 1e9
      ? `${(n / 1e6).toFixed(1)} MB`
      : `${(n / 1e9).toFixed(2)} GB`

/** 내 탭에서 받은 파일. 받은 것이 없으면 단추도 없다. */
export function DownloadsButton({ api, list }: { api: PitterClient['browser']; list: BrowserDownload[] }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  if (!list.length) return null
  const active = list.filter((d) => d.state === 'active').length
  const run = (id: string, a: 'cancel' | 'reveal' | 'clear') => void api.download(id, a).catch(() => {})
  return (
    <Popup
      open={open}
      onClose={() => setOpen(false)}
      button={
        <BarButton
          label={active ? t('browser.downloading', { n: active }) : t('browser.downloads')}
          disabled={false}
          pressed={open || active > 0}
          onClick={() => setOpen(!open)}
        >
          <DownloadIcon size={14} />
        </BarButton>
      }
    >
      <div role="group" aria-label={t('browser.downloads')} data-over-page className="browser-panel">
        {[...list].reverse().map((d) => (
          <div key={d.id} className="browser-download">
            <FileIcon size={14} />
            <div>
              <div className="browser-clip" title={d.name}>
                {d.name}
              </div>
              <small>
                {d.state === 'active'
                  ? d.total
                    ? `${size(d.received)} / ${size(d.total)} · ${Math.floor((d.received / d.total) * 100)}%`
                    : size(d.received)
                  : d.state === 'done'
                    ? size(d.received)
                    : t(`browser.download.${d.state}`)}
              </small>
            </div>
            {d.state === 'active' ? (
              <button type="button" className="text" onClick={() => run(d.id, 'cancel')}>
                {t('browser.download.cancel')}
              </button>
            ) : (
              <>
                {d.state === 'done' && (
                  <button type="button" className="text" onClick={() => run(d.id, 'reveal')}>
                    {t('browser.download.reveal')}
                  </button>
                )}
                <BarButton
                  label={t('browser.download.clear', { name: d.name })}
                  disabled={false}
                  onClick={() => run(d.id, 'clear')}
                >
                  <CloseIcon size={12} />
                </BarButton>
              </>
            )}
          </div>
        ))}
      </div>
    </Popup>
  )
}
