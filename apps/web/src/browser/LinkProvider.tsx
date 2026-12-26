import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { linkAction, LinkMenu, type LinkAction } from '../agent/LinkMenu.js'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { useMobileLayout } from '../mobile/layout.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { openBrowserUrl } from '../terminal/terminal-links.js'
import { browserErrorText } from './AddressBar.js'
import { Links, LinkTabs, type Follow } from './link-context.js'
import { resolveLink, safeWebAddress } from './link-routing.js'

export function LinkProvider({ store, children }: { store: PitterStore; children: ReactNode }) {
  const { settings } = usePitterSettings()
  const { t } = useI18n()
  const mobile = useMobileLayout()
  const desktop = !!window.pitter?.browser && !mobile
  const [menu, setMenu] = useState<LinkAction & { url: string }>()
  const open = useCallback(
    (url: string, split: boolean, background: boolean) => {
      void store.openBrowser(url, { background, split }).catch((e) => store.notify(new Error(browserErrorText(e, t))))
    },
    [store, t],
  )
  const follow = useCallback<Follow>(
    (e, raw, source) => {
      const url = safeWebAddress(raw)
      if (!url) return
      const route = resolveLink(e, source, settings)
      if (route === 'none') return
      e.preventDefault()
      if (route === 'actions') {
        // Pressing text uses the whole link as the anchor, so focus returns to the link after Esc.
        const target = e.target instanceof Element ? e.target : document.body
        const anchor = target.closest<HTMLElement>('a, [tabindex]') ?? document.body
        setMenu({ ...linkAction(url, anchor, e), url })
      } else if (route === 'app' && desktop)
        open(url, settings.openLinksInAppPlacement === 'split', settings.openLinksInAppInBackground || e.button === 1)
      else openBrowserUrl(url)
    },
    [desktop, settings, open],
  )
  const tabs = useMemo(
    () =>
      desktop
        ? [
            { label: t('link.tab'), run: (url: string) => open(url, false, false) },
            { label: t('link.split'), run: (url: string) => open(url, true, false) },
            { label: t('link.background'), run: (url: string) => open(url, false, true) },
          ]
        : [],
    [desktop, open, t],
  )
  const close = () => setMenu(undefined)
  return (
    <Links.Provider value={follow}>
      <LinkTabs.Provider value={tabs}>
        {children}
        {menu && (
          <div className="kr">
            <LinkMenu
              action={menu}
              close={close}
              open={() => {
                close()
                openBrowserUrl(menu.url)
              }}
              failed={() => store.notify(t('notes.copyFailed'))}
            />
          </div>
        )}
      </LinkTabs.Provider>
    </Links.Provider>
  )
}
