import { DEFAULT_PROFILE, type BrowserProfile, type ExtensionInfo, type ExtensionList } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ExtensionBridge } from '../../api/client.js'
import { useI18n } from '../../i18n/index.js'
import { CloseIcon } from '../../theme/icons.js'
import { useEscape } from '../../theme/useEscape.js'
import { BarButton } from '../AddressBar.js'
import { ProfileOptions } from '../ProfilesDialog.js'
import '../browser.css'
import { needsLogin } from './access.js'
import { ExtensionIcon } from './ExtensionButtons.js'
import { failOf } from './useExtensions.js'

type Run = Parameters<ExtensionBridge['act']>[0]

function turnOffText(busy: boolean, sure: boolean) {
  if (busy) return 'extensions.turningOff'
  return sure ? 'extensions.turnOffSure' : 'extensions.turnOff'
}

/** Turns extensions on, adds them and removes them per profile. */
export function ExtensionsDialog({
  api,
  profiles,
  profile: first = DEFAULT_PROFILE,
  onClose,
}: {
  api: ExtensionBridge
  profiles: BrowserProfile[]
  /** The current tab's profile. */
  profile?: string | undefined
  onClose(): void
}) {
  const { t } = useI18n()
  const [profile, setProfile] = useState(first)
  const [got, setGot] = useState<{ profile: string; list: ExtensionList }>()
  const [store, setStore] = useState('')
  /** The task in progress. Nothing else can be pressed until it ends. */
  const [busy, setBusy] = useState<'use' | 'add' | 'one'>()
  const [failed, setFailed] = useState<string>()
  const [said, setSaid] = useState('')
  /** Things that need a second press: the id of the extension to turn off or remove. */
  const [sure, setSure] = useState<string>()
  const turn = useRef(0)
  useEscape(onClose)

  const load = useCallback(async () => {
    const mine = ++turn.current
    const list = await api.act({ do: 'list', profile })
    if (mine === turn.current) setGot({ profile, list })
  }, [api, profile])
  useEffect(() => {
    void load().catch(() => {})
    return api.onNews((n) => n.kind === 'list' && void load().catch(() => {}))
  }, [api, load])

  const run = async (a: Run, kind: 'use' | 'add' | 'one', done: (name?: string) => string = () => '') => {
    setFailed(undefined)
    setSaid('')
    setSure(undefined)
    setBusy(kind)
    const r = (await api.act(a).catch((e: unknown) => ({ ok: false, why: 'other', error: String(e) }))) as Awaited<
      ReturnType<typeof api.act<Extract<Run, { do: 'use' }>>>
    >
    setBusy(undefined)
    setFailed(failOf(r, t))
    if (r.ok) setSaid(done(r.name))
    await load().catch(() => {})
    return r.ok
  }
  const list = got?.profile === profile ? got.list : undefined
  const off = busy !== undefined
  const turnOff = turnOffText(busy === 'use', sure === 'use')
  return (
    <div className="browser-history" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t('extensions')} className="browser-import">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingLeft: 8 }}>
          <h2 style={{ flex: 1, margin: 0, fontSize: 13.5 }}>{t('extensions')}</h2>
          <BarButton label={t('extensions.close')} disabled={false} onClick={onClose}>
            <CloseIcon size={14} />
          </BarButton>
        </div>
        {failed && (
          <p role="alert" className="bad">
            {failed}
          </p>
        )}
        {said && <p role="status">{said}</p>}
        {profiles.length > 0 && (
          <label className="browser-permission">
            <span>{t('browser.profile')}</span>
            <select
              value={profile}
              disabled={off}
              onChange={(e) => {
                setFailed(undefined)
                setSaid('')
                setSure(undefined)
                setProfile(e.target.value)
              }}
            >
              <ProfileOptions profiles={profiles} />
            </select>
          </label>
        )}
        {list?.broken && (
          <p role="alert" className="bad">
            {t('extensions.broken')}
          </p>
        )}
        {list && !list.on && !list.broken && (
          <>
            <p>{t('extensions.offNote')}</p>
            <p>{t('extensions.diskNote')}</p>
            <footer>
              <button
                type="button"
                className="main"
                disabled={off}
                onClick={() => void run({ do: 'use', profile, on: true }, 'use')}
              >
                {t(busy === 'use' ? 'extensions.turningOn' : 'extensions.turnOn')}
              </button>
            </footer>
          </>
        )}
        {list?.on && !list.broken && (
          <>
            <form
              className="browser-strip"
              onSubmit={(e) => {
                e.preventDefault()
                const input = store.trim()
                if (!input || off) return
                const added = (name = '') => t('extensions.added', { name })
                void run({ do: 'store', profile, input }, 'add', added).then((ok) => ok && setStore(''))
              }}
            >
              <input
                aria-label={t('extensions.fromStore')}
                placeholder={t('extensions.storeInput')}
                value={store}
                maxLength={2048}
                onChange={(e) => setStore(e.target.value)}
              />
              <button type="submit" className="text" disabled={off || !store.trim()}>
                {t(busy === 'add' ? 'extensions.adding' : 'extensions.add')}
              </button>
            </form>
            {list.extensions.length === 0 && <p>{t('extensions.empty')}</p>}
            <ul className="extension-list">
              {list.extensions.map((x) => (
                <Row
                  key={x.id}
                  of={x}
                  off={off}
                  sure={sure === x.id}
                  run={(a) => void run(a, 'one')}
                  profile={profile}
                  onSure={(on) => setSure(on ? x.id : undefined)}
                />
              ))}
            </ul>
            <p>{t('extensions.diskNote')}</p>
            <footer>
              <button
                type="button"
                disabled={off}
                style={{ marginRight: 'auto' }}
                onBlur={() => setSure(undefined)}
                onClick={() => {
                  if (sure !== 'use') return setSure('use')
                  void run({ do: 'use', profile, on: false }, 'use')
                }}
              >
                {t(turnOff)}
              </button>
              <button type="button" disabled={off} onClick={() => void run({ do: 'unpacked', profile }, 'add')}>
                {t('extensions.unpacked')}
              </button>
              <button
                type="button"
                disabled={off}
                onClick={() => {
                  void api.act({ do: 'storePage', profile }).catch(() => {})
                  onClose()
                }}
              >
                {t('extensions.store')}
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  )
}

function Row(p: {
  of: ExtensionInfo
  off: boolean
  sure: boolean
  profile: string
  run(a: Run): void
  onSure(on: boolean): void
}) {
  const { t } = useI18n()
  const { of: x, off, profile } = p
  const button = (label: string, name: string, onClick: () => void) => (
    <button type="button" className="text" aria-label={`${x.name} ${name}`} disabled={off} onClick={onClick}>
      {label}
    </button>
  )
  return (
    <li>
      <ExtensionIcon src={x.iconDataUrl} size={24} />
      <div>
        <div className="browser-clip" title={x.name}>
          {x.name}
        </div>
        <small>
          {x.version} · {t(`extensions.source.${x.source}`)}
        </small>
        {x.heldUpdateVersion && <small>{t('extensions.held', { version: x.heldUpdateVersion })}</small>}
        {needsLogin(x.permissions) && <small>{t('extensions.unsupported')}</small>}
        {x.loadError && <small className="bad">{t('extensions.loadError', { error: x.loadError })}</small>}
        <div className="acts">
          {x.heldUpdateVersion &&
            button(t('extensions.review'), t('extensions.review'), () => p.run({ do: 'review', id: x.id }))}
          {x.hasOptionsPage &&
            x.enabled &&
            button(t('extensions.options'), t('extensions.options'), () => p.run({ do: 'options', profile, id: x.id }))}
          {x.source === 'unpacked' &&
            button(t('extensions.reload'), t('extensions.reload'), () => p.run({ do: 'reload', id: x.id }))}
          {button(t(p.sure ? 'extensions.removeSure' : 'extensions.remove'), t('extensions.remove'), () =>
            p.sure ? p.run({ do: 'remove', id: x.id }) : p.onSure(true),
          )}
        </div>
      </div>
      <input
        type="checkbox"
        checked={x.enabled}
        disabled={off}
        aria-label={t('extensions.toggle', { name: x.name })}
        onChange={(e) => p.run({ do: 'enable', profile, id: x.id, on: e.target.checked })}
      />
    </li>
  )
}
