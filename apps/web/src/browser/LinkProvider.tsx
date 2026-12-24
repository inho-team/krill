import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { resolveLink, safeWebAddress, type Source } from './link-routing.js'
import type { PitterStore } from '../api/store.js'
import { ContextMenu } from '../chrome/ContextMenu.js'
import { useI18n } from '../i18n/index.js'
import { useMobileLayout } from '../mobile/layout.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { browserErrorText } from './AddressBar.js'

type Follow = (e: MouseEvent, url: string, source: Source) => void
const Links = createContext<Follow | undefined>(undefined)
export const useWebLink = () => useContext(Links)

export function LinkProvider({ store, children }: { store: PitterStore; children: ReactNode }) {
  const { settings } = usePitterSettings()
  const { t } = useI18n()
  const mobile = useMobileLayout()
  const desktop = !!window.pitter?.browser && !mobile
  const [menu, setMenu] = useState<{ url: string; x: number; y: number; keyboard: boolean }>()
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
        const keyboard = !e.clientX && !e.clientY
        const rect = keyboard && e.target instanceof Element ? e.target.getBoundingClientRect() : undefined
        setMenu({ url, x: rect?.left ?? e.clientX, y: rect?.bottom ?? e.clientY, keyboard })
      } else if (route === 'app' && desktop)
        open(url, settings.openLinksInAppPlacement === 'split', settings.openLinksInAppInBackground || e.button === 1)
      else window.open(url, '_blank', 'noopener,noreferrer')
    },
    [desktop, settings, open],
  )
  const dismiss = () => setMenu(undefined)
  return (
    <Links.Provider value={follow}>
      {children}
      {menu && (
        <div className="kr">
          <ContextMenu
            {...menu}
            heading={menu.url}
            onDismiss={dismiss}
            onPicked={dismiss}
            items={[
              { label: t('link.system'), run: () => window.open(menu.url, '_blank', 'noopener,noreferrer') },
              ...(desktop
                ? [
                    { label: t('link.tab'), run: () => open(menu.url, false, false) },
                    { label: t('link.split'), run: () => open(menu.url, true, false) },
                    { label: t('link.background'), run: () => open(menu.url, false, true) },
                  ]
                : []),
              {
                label: t('link.copy'),
                run: async () => {
                  try {
                    await navigator.clipboard.writeText(menu.url)
                  } catch {
                    store.notify(new Error(t('settings.clipboardError')))
                  }
                },
              },
            ]}
          />
        </div>
      )}
    </Links.Provider>
  )
}
