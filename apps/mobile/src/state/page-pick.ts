import { notesMessage, type BrowserSend, type PickedElement } from '@pitter/protocol'
import { RequestFailed } from '../connection/api'
import type { Translate } from '../i18n/text'
import type { Lists } from './lists'
import { whoIs, type SessionRef } from './views'

export type ChatChoice = { id: string; label: string; help?: string; ref: SessionRef }
const idOf = (s: SessionRef) => `${s.hostId}/${s.sessionId}`

/** 요소를 보낼 수 있는 채팅. 공간을 만든 채팅이 앞이고, 나머지는 최근에 움직인 순서다. */
export function chatChoices(l: Lists, assistant: string, first?: SessionRef): ChatChoice[] {
  const top = first && idOf(first)
  return (
    Object.values(l.sessions)
      .flat()
      // 터미널에서 도는 에이전트는 채팅이 아니다.
      .filter((s) => !s.terminalId && !s.hidden)
      .sort((a, b) => Number(idOf(b) === top) - Number(idOf(a) === top) || b.updatedAt - a.updatedAt)
      .map((s) => {
        const who = whoIs(l, s)
        const label = who.assistant ? assistant : who.name
        const help = [s.title === label ? undefined : s.title, who.host, who.branch].filter(Boolean).join(' · ')
        return {
          id: idOf(s),
          label,
          ...(help ? { help } : {}),
          ref: { hostId: s.hostId, sessionId: s.sessionId },
        }
      })
  )
}

/** 어느 채팅인지 분명할 때만 미리 고른다. */
export function chosenChat(all: ChatChoice[], picked: string | undefined, first?: SessionRef): ChatChoice | undefined {
  if (picked !== undefined) return all.find((c) => c.id === picked)
  return (first && all.find((c) => c.id === idOf(first))) ?? (all.length === 1 ? all[0] : undefined)
}

/** 채팅에 보낼 글. 보내기 전에 이 글을 그대로 보여 준다. */
export const messageOf = (element: PickedElement, say: string, withImage: boolean) =>
  notesMessage([{ element, say }], [withImage && element.image ? [1] : []])

export function sending(element: PickedElement, say: string, to: SessionRef, withImage: boolean): BrowserSend {
  const images = withImage && element.image ? [element.image] : []
  return { ...to, text: messageOf(element, say, withImage), ...(images.length ? { images } : {}) }
}

/** 바깥으로 올라온 길을 기억해, 안쪽으로 가면 되짚는다. */
export type Picked = { element: PickedElement; trail: PickedElement[] }
export const outside = (p: Picked, element: PickedElement): Picked => ({ element, trail: [...p.trail, p.element] })
export const inside = (p: Picked): Picked | undefined =>
  p.trail.length ? { element: p.trail.at(-1)!, trail: p.trail.slice(0, -1) } : undefined

export function pickProblem(t: Translate, e: unknown): string {
  const code = e instanceof RequestFailed ? e.code : undefined
  if (code === 'session_gone') return t('pick.fail.chat')
  if (code === 'no_images') return t('pick.fail.images')
  if (code === 'page_closed' || code === 'not_found') return t('browser.fail.page')
  return t('browser.fail.other')
}
