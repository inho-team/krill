import { BROWSER_AGENT_SIZE } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { usePitter, type PitterStore, type SpaceTab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { browserErrorText } from './AddressBar.js'

const HINT_MS = 4000

/** State and actions of a screen that views one space. Shared by desktop and phone. */
export function useSpace(store: PitterStore, tab: SpaceTab) {
  const { t } = useI18n()
  const space = usePitter(store, (s) => s.browserSpaces).find((s) => s.id === tab.spaceId)
  const [picked, setPicked] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState(false)
  /** The site whose login was chosen to be saved when giving it back. */
  const [save, setSave] = useState<string>()

  /** Unless this is the Mac's Pitter app, which can place the page in this window, it is operated through screen streaming. */
  const remote = !window.pitter?.browser
  const pages = space?.pages ?? []
  const page = pages.find((p) => p.id === picked) ?? pages.find((p) => p.id === space?.last?.pageId) ?? pages.at(-1)
  const mine = space?.state === 'user' && !!space.remote === remote
  const elsewhere = space?.state === 'user' && !mine

  // New windows opened while I operate (login popups and so on) come to the front; when closed, the page that opened them returns.
  const known = useRef(new Map<string, string | undefined>())
  const shown = useRef<string>(undefined)
  const ids = pages.map((p) => p.id).join(' ')
  useEffect(() => {
    const fresh = pages.findLast((p) => p.openerId && !p.background && !known.current.has(p.id))
    if (mine && known.current.size && fresh) setPicked(fresh.id)
    else if (shown.current && known.current.has(shown.current) && !pages.some((p) => p.id === shown.current)) {
      let back = known.current.get(shown.current)
      while (back && !pages.some((p) => p.id === back)) back = known.current.get(back)
      if (back) setPicked(back)
    }
    known.current = new Map(pages.map((p) => [p.id, p.openerId]))
    // Checked only when a page appears or disappears.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, mine])
  // Changed after the effect above has seen the previously shown page.
  useEffect(() => {
    shown.current = page?.id
  })
  useEffect(() => {
    if (!hint) return
    const timer = setTimeout(() => setHint(false), HINT_MS)
    return () => clearTimeout(timer)
  }, [hint])

  const api = store.client.browser
  const run = (p: Promise<void>) => {
    setBusy(true)
    void p.catch((e: unknown) => store.notify(new Error(browserErrorText(e, t)))).finally(() => setBusy(false))
  }
  const last = space?.last
  const site = mine && !space.kept ? page?.site : undefined
  return {
    api,
    space,
    pages,
    page,
    pick: setPicked,
    remote,
    mine,
    elsewhere,
    busy,
    run,
    name: space?.who ?? t('space.agent'),
    /** Shows brief guidance when pressed while the agent operates. */
    hint: hint && !mine,
    showHint: () => setHint(true),
    /** Where the agent last pressed (0..1). */
    point:
      !mine && !elsewhere && last?.point && last.pageId === page?.id
        ? { x: last.point.x / BROWSER_AGENT_SIZE.width, y: last.point.y / BROWSER_AGENT_SIZE.height }
        : undefined,
    /** The reason shown instead of the image. */
    why:
      space?.state === 'interrupted'
        ? t('space.interrupted')
        : !page
          ? t('space.empty')
          : page.sleeping
            ? t('space.sleeping')
            : mine && page.error
              ? `${t('browser.failed')} ${page.error.text}`
              : undefined,
    site,
    saving: site !== undefined && save === site,
    setSaving: (on: boolean) => setSave(on ? site : undefined),
    take: () => {
      setHint(false)
      if (space) run(api.takeSpace(space.id, remote))
    },
    giveBack: () => {
      if (space) run(api.returnSpace(space.id, save !== undefined && save === site ? save : undefined))
      setSave(undefined)
    },
    finish: () => space && run(api.finishSpace(space.id)),
    answer: (allow: boolean) => space?.ask && run(api.answerSpace(space.id, space.ask.id, allow)),
  }
}

/** Tab name: the title, or the address's host. */
export const pageLabel = (p: { title: string; url: string }) => p.title || URL.parse(p.url)?.host || p.url
