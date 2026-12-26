import type { ExtensionBar, ExtensionFail, ExtensionPanel, ExtensionResult } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { ExtensionBridge } from '../../api/client.js'
import { serverText, type Translate } from '../../i18n/index.js'

export const failText = (r: { why: ExtensionFail; error?: string }, t: Translate) =>
  r.why === 'other' ? serverText(r.error) || t('extensions.fail.other') : t(`extensions.fail.${r.why}`)

/** undefined if it worked or the user stopped it. */
export const failOf = (r: ExtensionResult, t: Translate) => (r.ok || r.why === 'cancelled' ? undefined : failText(r, t))

/** Buttons of the extensions usable on this page. null for profiles without extensions turned on. */
export function useBar(
  api: ExtensionBridge | undefined,
  pageId: string,
  active: boolean,
  /** Navigating clears the badges that differ per page. */
  pageKey: string,
): ExtensionBar | null {
  const [got, setGot] = useState<{ pageId: string; bar: ExtensionBar | null }>()
  useEffect(() => {
    if (!api || !active) return
    let off = false
    const load = () =>
      void api.act({ do: 'bar', page: pageId }).then(
        (bar) => !off && setGot({ pageId, bar }),
        () => {},
      )
    load()
    const stop = api.onNews((n) => (n.kind === 'bar' || n.kind === 'list') && load())
    return () => {
      off = true
      stop()
    }
  }, [api, pageId, active, pageKey])
  return got?.pageId === pageId ? got.bar : null
}

/** The pane to show beside this page: the page's own first, otherwise the tab's. */
export const panelFor = (all: ExtensionPanel[], pageId: string) => {
  const mine = all.filter((p) => p.workspaceId === pageId || p.browserPageId === pageId)
  return (
    mine.find((p) => p.browserPageId === pageId) ??
    mine.find((p) => p.browserPageId === undefined && !p.hiddenOnPageIds?.includes(pageId))
  )
}

export function usePanel(api: ExtensionBridge | undefined, pageId: string, active: boolean) {
  const [all, setAll] = useState<ExtensionPanel[]>([])
  useEffect(() => {
    if (!api || !active) return
    let newer = false
    const stop = api.onNews((n) => {
      if (n.kind !== 'panels') return
      newer = true
      setAll(n.panels)
    })
    void api.act({ do: 'panels' }).then(
      (got) => !newer && setAll(got),
      () => {},
    )
    return () => {
      newer = true
      stop()
    }
  }, [api, active])
  const panel = panelFor(all, pageId)
  const id = panel?.id
  // Tells which page shortcuts pressed in the side pane and prompts from extensions belong to.
  useEffect(() => {
    if (api && active && id) void api.act({ do: 'panelShown', panel: id, page: pageId }).catch(() => {})
  }, [api, active, id, pageId])
  return panel
}
