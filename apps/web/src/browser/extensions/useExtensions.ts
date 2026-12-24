import type { ExtensionBar, ExtensionFail, ExtensionPanel, ExtensionResult } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { ExtensionBridge } from '../../api/client.js'
import type { Translate } from '../../i18n/index.js'

export const failText = (r: { why: ExtensionFail; error?: string }, t: Translate) =>
  r.why === 'other' ? r.error || t('extensions.fail.other') : t(`extensions.fail.${r.why}`)

/** 됐거나 사용자가 스스로 그만두었으면 undefined. */
export const failOf = (r: ExtensionResult, t: Translate) => (r.ok || r.why === 'cancelled' ? undefined : failText(r, t))

/** 이 페이지에서 쓸 수 있는 확장의 단추. 확장을 켜지 않은 프로필이면 null이다. */
export function useBar(
  api: ExtensionBridge | undefined,
  pageId: string,
  active: boolean,
  /** 옮겨 가면 페이지마다 다른 배지가 지워진다. */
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

/** 이 페이지 옆에 보일 칸: 그 페이지의 것이 먼저고, 없으면 탭의 것이다. */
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
  // 옆 칸에서 누른 단축키와 확장의 물음이 어느 페이지의 것인지 알린다.
  useEffect(() => {
    if (api && active && id) void api.act({ do: 'panelShown', panel: id, page: pageId }).catch(() => {})
  }, [api, active, id, pageId])
  return panel
}
