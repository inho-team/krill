import type { ExtensionBar, ExtensionButton, ExtensionMenu, ExtensionMenuItem, ExtensionResult } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import type { ExtensionBridge } from '../../api/client.js'
import { useI18n } from '../../i18n/index.js'
import { BackIcon, DotsIcon, PuzzleIcon } from '../../theme/icons.js'
import { BarButton } from '../AddressBar.js'
import { Popup } from '../BrowserTools.js'
import { failOf } from './useExtensions.js'
import './extensions.css'

/** Chrome shows up to four characters in a badge. */
const BADGE_MAX = 4

export function ExtensionIcon({ src, dim, size = 16 }: { src: string | null; dim?: boolean; size?: number }) {
  return src ? (
    <img src={src} alt="" width={size} height={size} className="extension-icon" data-dim={dim || undefined} />
  ) : (
    <PuzzleIcon size={size - 2} />
  )
}

/** Extension buttons in the address bar: the pinned ones, and a list of all. */
export function ExtensionButtons(p: {
  api: ExtensionBridge
  pageId: string
  bar: ExtensionBar
  onManage(): void
  onFail(text: string): void
}) {
  const { t } = useI18n()
  const { api, pageId, bar } = p
  const root = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  /** The menu of one extension opened from the list. */
  const [one, setOne] = useState<string>()
  const chosen = bar.actions.find((a) => a.extensionId === one)
  const tell = async (r: Promise<ExtensionResult>) => {
    const text = failOf(
      await r.catch((e: unknown) => ({ ok: false as const, why: 'other' as const, error: String(e) })),
      t,
    )
    if (text) p.onFail(text)
  }
  const press = (id: string, popupOnly = false) => {
    const all = [...(root.current?.querySelectorAll<HTMLElement>('[data-extension]') ?? [])]
    const at = all.find((e) => e.dataset.extension === id) ?? root.current?.querySelector('.browser-pop')
    if (!at) return
    const { x, y, width, height } = at.getBoundingClientRect()
    void tell(
      api.act({
        do: 'press',
        page: pageId,
        id,
        anchor: { x, y, width, height },
        ...(popupOnly ? { popupOnly: true } : {}),
      }),
    )
  }
  const latest = useRef(press)
  useEffect(() => {
    latest.current = press
  })
  // When an extension opens its own popup or is opened with a shortcut. Only the screen knows the button's position.
  useEffect(
    () => api.onNews((n) => n.kind === 'popup' && n.pageId === pageId && latest.current(n.extensionId, true)),
    [api, pageId],
  )
  const close = () => {
    setOpen(false)
    setOne(undefined)
  }
  return (
    <div ref={root} className="extension-bar">
      {bar.actions
        .filter((a) => a.pinned)
        .map((a) => (
          <button
            key={a.extensionId}
            type="button"
            data-extension={a.extensionId}
            className="extension-button"
            aria-label={a.title}
            title={a.title}
            aria-disabled={!a.enabled || undefined}
            onClick={() => press(a.extensionId)}
            onContextMenu={(e) => {
              e.preventDefault()
              setOne(a.extensionId)
              setOpen(true)
            }}
          >
            <ExtensionIcon src={a.iconDataUrl} dim={!a.enabled} />
            <Badge of={a} />
          </button>
        ))}
      <Popup
        open={open}
        onClose={close}
        button={
          <BarButton
            label={t('extensions')}
            disabled={false}
            pressed={open}
            onClick={() => (open ? close() : setOpen(true))}
          >
            <PuzzleIcon size={14} />
          </BarButton>
        }
      >
        <div role="menu" aria-label={chosen?.name ?? t('extensions')} className="browser-menu">
          {chosen ? (
            <One
              key={chosen.extensionId}
              api={api}
              pageId={pageId}
              profile={bar.profileId}
              of={chosen}
              onBack={() => setOne(undefined)}
              onDone={close}
              run={(r) => void tell(r)}
            />
          ) : (
            <>
              {bar.actions.length === 0 && <div className="note">{t('extensions.none')}</div>}
              {bar.actions.map((a) => (
                <div key={a.extensionId} className="extension-row">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!a.enabled}
                    onClick={() => {
                      close()
                      // Opens after the list closes and the page is back. Opened earlier, it loses focus and closes at once.
                      setTimeout(() => latest.current(a.extensionId))
                    }}
                  >
                    <ExtensionIcon src={a.iconDataUrl} dim={!a.enabled} />
                    <span className="browser-clip">{a.name}</span>
                  </button>
                  <BarButton
                    label={t('extensions.more', { name: a.name })}
                    disabled={false}
                    onClick={() => setOne(a.extensionId)}
                  >
                    <DotsIcon size={14} />
                  </BarButton>
                </div>
              ))}
              <hr />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  close()
                  void tell(api.act({ do: 'storePage', profile: bar.profileId }))
                }}
              >
                {t('extensions.store')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  close()
                  p.onManage()
                }}
              >
                {t('extensions.manage')}
              </button>
            </>
          )}
        </div>
      </Popup>
    </div>
  )
}

function Badge({ of: a }: { of: ExtensionButton }) {
  const text = [...new Intl.Segmenter().segment(a.badgeText)].slice(0, BADGE_MAX).map((s) => s.segment)
  if (!text.length) return null
  return (
    // The extension decides the color.
    <span
      style={{
        ...(a.badgeBackgroundColor ? { background: a.badgeBackgroundColor } : {}),
        ...(a.badgeTextColor ? { color: a.badgeTextColor } : {}),
      }}
    >
      {text.join('')}
    </span>
  )
}

/** One extension's menu: pin, options, items added by the extension, remove. */
function One(p: {
  api: ExtensionBridge
  pageId: string
  profile: string
  of: ExtensionButton
  onBack(): void
  onDone(): void
  run(r: Promise<ExtensionResult>): void
}) {
  const { t } = useI18n()
  const { api, pageId, profile } = p
  const { extensionId: id, name, pinned, hasOptionsPage } = p.of
  const [menu, setMenu] = useState<ExtensionMenu | null>()
  const [sure, setSure] = useState(false)
  useEffect(() => {
    let off = false
    void api.act({ do: 'menu', profile, id, page: pageId }).then(
      (m) => !off && setMenu(m),
      () => {},
    )
    return () => {
      off = true
    }
  }, [api, profile, id, pageId])
  const item = (label: string, run: () => Promise<ExtensionResult>) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        p.onDone()
        p.run(run())
      }}
    >
      {label}
    </button>
  )
  const items = menu?.groups.flatMap((g) => g.items) ?? []
  return (
    <>
      <div className="extension-head">
        <BarButton label={t('extensions.back')} disabled={false} onClick={p.onBack}>
          <BackIcon size={14} />
        </BarButton>
        <ExtensionIcon src={p.of.iconDataUrl} />
        <span className="browser-clip">{name}</span>
      </div>
      {item(t(pinned ? 'extensions.unpin' : 'extensions.pin'), () => api.act({ do: 'pin', profile, id, on: !pinned }))}
      {hasOptionsPage && item(t('extensions.options'), () => api.act({ do: 'options', profile, id }))}
      {menu && items.length > 0 && (
        <>
          <hr />
          <Items
            all={items}
            click={(key) => {
              p.onDone()
              p.run(api.act({ do: 'menuClick', token: menu.token, id, key }))
            }}
          />
        </>
      )}
      <hr />
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          if (!sure) return setSure(true)
          p.onDone()
          p.run(api.act({ do: 'remove', id }))
        }}
      >
        {t(sure ? 'extensions.removeSure' : 'extensions.remove')}
      </button>
    </>
  )
}

/** Items added by the extension. Nested items are indented below their name. */
function Items({ all, click }: { all: ExtensionMenuItem[]; click(key: string): void }) {
  return all.map((i) =>
    i.type === 'separator' ? (
      <hr key={i.key} />
    ) : i.children.length ? (
      <div key={i.key} role="group" aria-label={i.title} className="extension-items">
        <div className="note">{i.title}</div>
        <Items all={i.children} click={click} />
      </div>
    ) : (
      <button
        key={i.key}
        type="button"
        disabled={!i.enabled}
        role={i.type === 'normal' ? 'menuitem' : i.type === 'radio' ? 'menuitemradio' : 'menuitemcheckbox'}
        {...(i.type === 'normal' ? {} : { 'aria-checked': i.checked })}
        onClick={() => click(i.key)}
      >
        {i.title}
      </button>
    ),
  )
}
