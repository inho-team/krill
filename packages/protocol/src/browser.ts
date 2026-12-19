import * as z from 'zod'

/** 내 브라우저 탭 하나. id는 `me-p1`처럼 공간과 번호로 만들고 번호는 다시 쓰지 않는다. */
export type BrowserPage = {
  id: string
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  /** 앱을 다시 켠 뒤 아직 열지 않은 탭. 볼 때 연다. */
  sleeping?: true
  /** 열지 못했거나 멈춘 이유. */
  error?: { code: number; text: string }
  /** 이 페이지를 새 창으로 연 페이지. */
  openerId?: string
  /** 뒤에서 열린 새 창(⌘클릭). */
  background?: true
}

/** 에이전트 페이지의 크기(페이지 좌표). */
export const BROWSER_AGENT_SIZE = { width: 1280, height: 800 }

/** 에이전트가 만든 공간. 로컬 창에만 보낸다. */
export type BrowserSpaceView = {
  id: string
  name: string
  /** interrupted: krill을 끄면서 끝난 공간. 이어서 실행하지 않는다. */
  state: 'agent' | 'interrupted'
  /** 지금 스크립트를 실행하는 중인지. */
  running: boolean
  ticket?: string
  /** 세션이나 티켓으로 찾은 팀원 이름. */
  who?: string
  pages: BrowserPage[]
  last?: BrowserActivity
}
/** 마지막 동작. 적은 글과 전체 주소는 담지 않는다. */
export type BrowserActivity = {
  at: number
  do: string
  pageId?: string
  /** 주소의 호스트. */
  site?: string
  /** 실패한 이유의 코드. */
  error?: string
  /** 마지막으로 누른 자리(페이지 좌표). */
  point?: { x: number; y: number }
}

/** 내 탭 전체와 에이전트 공간. */
export type BrowserSnapshot = { available: boolean; pages: BrowserPage[]; spaces: BrowserSpaceView[] }

/** 로컬 창에만 보낸다(폰에는 내 탭을 보내지 않는다). */
export type BrowserServerMessage = { v: 1; type: 'browser.changed' } & BrowserSnapshot

/** 주소 줄에 적은 글. */
export const BrowserAddress = z.object({ url: z.string().max(8192) }).strict()
