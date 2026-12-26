import { BROWSER_PERMISSIONS, type BrowserSitePermissions } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import { BarButton } from './AddressBar.js'
import './browser.css'

const label = (kind: string, t: Translate) => {
  const known = BROWSER_PERMISSIONS.find((k) => k === kind)
  return known ? t(`browser.permission.${known}`) : t('browser.permission.app', { app: kind.slice(4) })
}

/** Views and changes the permissions answered per site. The current site shows all of them even if never answered. */
export function SiteSettings({
  api,
  url,
  profile,
  onClose,
}: {
  api: PitterClient['browser']
  url: string
  /** The profile whose cookies and data will be cleared. */
  profile: string | undefined
  onClose(): void
}) {
  const { t } = useI18n()
  const [sites, setSites] = useState<BrowserSitePermissions[]>()
  const [failed, setFailed] = useState(false)
  const [asking, setAsking] = useState(false)
  const [done, setDone] = useState(false)
  useEscape(onClose)
  useEffect(() => {
    void api.permissions().then(setSites, () => setFailed(true))
  }, [api])
  const at = URL.parse(url)
  const here = at && /^https?:$/.test(at.protocol) ? at.origin : undefined
  const change = (origin: string, kind: string, allow: boolean | null) =>
    void api
      .setPermission({ origin, kind, allow })
      .then(() => api.permissions())
      .then(setSites, () => setFailed(true))
  const row = (origin: string, kind: string, allow: boolean | undefined) => (
    <label key={kind} className="browser-permission">
      <span>{label(kind, t)}</span>
      <select
        aria-label={`${origin} ${label(kind, t)}`}
        value={allow === undefined ? '' : String(allow)}
        onChange={(e) => change(origin, kind, e.target.value === '' ? null : e.target.value === 'true')}
      >
        <option value="">{t('browser.permission.ask')}</option>
        <option value="true">{t('browser.permission.allow')}</option>
        <option value="false">{t('browser.permission.deny')}</option>
      </select>
    </label>
  )
  const mine = sites?.find((s) => s.origin === here)?.answers ?? {}
  const others = sites?.filter((s) => s.origin !== here) ?? []
  return (
    <div className="browser-history" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t('browser.permissions')}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingLeft: 8 }}>
          <h2 style={{ flex: 1, margin: 0, fontSize: 13.5 }}>{t('browser.permissions')}</h2>
          <BarButton label={t('browser.permissionsClose')} disabled={false} onClick={onClose}>
            <CloseIcon size={14} />
          </BarButton>
        </div>
        {failed && (
          <p role="alert" style={{ margin: '10px 8px 0', fontSize: 12.5, color: 'var(--redtext)' }}>
            {t('browser.permissionsFailed')}
          </p>
        )}
        <ul>
          {sites && here && (
            <li>
              <h3>{here}</h3>
              {BROWSER_PERMISSIONS.map((k) => row(here, k, mine[k]))}
              {Object.keys(mine)
                .filter((k) => k.startsWith('app:'))
                .map((k) => row(here, k, mine[k]))}
            </li>
          )}
          {others.map((s) => (
            <li key={s.origin}>
              <h3>{s.origin}</h3>
              {Object.entries(s.answers).map(([k, v]) => row(s.origin, k, v))}
            </li>
          ))}
        </ul>
        <div className="browser-strip">
          <span style={{ flex: 1 }}>{t(done ? 'browser.dataCleared' : 'browser.dataNote')}</span>
          {!done && (
            <button
              type="button"
              className="text"
              onBlur={() => setAsking(false)}
              onClick={() => {
                setAsking(!asking)
                if (asking)
                  void api.clearData(profile).then(
                    () => setDone(true),
                    () => setFailed(true),
                  )
              }}
            >
              {t(asking ? 'browser.dataClearSure' : 'browser.dataClear')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
