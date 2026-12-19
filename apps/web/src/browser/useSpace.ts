import { BROWSER_AGENT_SIZE } from '@krill/protocol'
import { useEffect, useRef, useState } from 'react'
import { useKrill, type KrillStore, type SpaceTab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { browserErrorText } from './AddressBar.js'

const HINT_MS = 4000

/** 공간 하나를 보는 화면의 상태와 할 일. 데스크톱과 폰이 함께 쓴다. */
export function useSpace(store: KrillStore, tab: SpaceTab) {
  const { t } = useI18n()
  const space = useKrill(store, (s) => s.browserSpaces).find((s) => s.id === tab.spaceId)
  const [picked, setPicked] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState(false)
  /** 돌려줄 때 로그인을 저장하기로 고른 사이트. */
  const [save, setSave] = useState<string>()

  /** 페이지를 이 창에 놓을 수 있는 맥의 krill 앱이 아니면, 화면 전송으로 조작한다. */
  const remote = !window.krill?.browser
  const pages = space?.pages ?? []
  const page = pages.find((p) => p.id === picked) ?? pages.find((p) => p.id === space?.last?.pageId) ?? pages.at(-1)
  const mine = space?.state === 'user' && !!space.remote === remote
  const elsewhere = space?.state === 'user' && !mine

  // 내가 조작하는 동안 열린 새 창(로그인 팝업 등)은 앞으로 온다.
  const known = useRef<string[]>([])
  const ids = pages.map((p) => p.id).join(' ')
  useEffect(() => {
    const fresh = pages.findLast((p) => p.openerId && !p.background && !known.current.includes(p.id))
    if (mine && known.current.length && fresh) setPicked(fresh.id)
    known.current = pages.map((p) => p.id)
    // 페이지가 생기거나 사라질 때만 본다.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, mine])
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
    /** 에이전트가 조작하는 동안 누르면 잠깐 안내한다. */
    hint: hint && !mine,
    showHint: () => setHint(true),
    /** 에이전트가 마지막으로 누른 자리(0..1). */
    point:
      !mine && !elsewhere && last?.point && last.pageId === page?.id
        ? { x: last.point.x / BROWSER_AGENT_SIZE.width, y: last.point.y / BROWSER_AGENT_SIZE.height }
        : undefined,
    /** 그림 대신 보일 이유. */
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

/** 탭 이름: 제목, 없으면 주소의 호스트. */
export const pageLabel = (p: { title: string; url: string }) => p.title || URL.parse(p.url)?.host || p.url
