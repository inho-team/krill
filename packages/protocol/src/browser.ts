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
  /** 로그인을 저장할 사이트. 사용자가 조작하는 에이전트 공간의 페이지에만 있다. */
  site?: string
}

/** 에이전트가 사용자에게 부탁한 일. id는 본 요청에만 답하게 하는 값이다. */
export type BrowserAsk = { id: string } & (
  | { kind: 'handoff'; reason: string }
  | { kind: 'login'; site: string }
  | { kind: 'permission'; site: string; what: string[] }
)

/** 에이전트 페이지의 크기(페이지 좌표). */
export const BROWSER_AGENT_SIZE = { width: 1280, height: 800 }

/** 에이전트가 만든 공간. 등록한 폰에도 보낸다. */
export type BrowserSpaceView = {
  id: string
  name: string
  /**
   * 누가 조작하는지(설계 4.1절). waiting: 사용자의 답을 기다린다.
   * interrupted: Pitter를 끄면서 끝난 공간. 이어서 실행하지 않는다.
   */
  state: 'agent' | 'waiting' | 'user' | 'interrupted'
  /** 사용자가 맥의 Pitter 창이 아니라 폰이나 다른 브라우저 화면에서 조작한다. */
  remote?: true
  ask?: BrowserAsk
  /** 에이전트가 일을 끝내며 페이지를 남긴 공간. 돌려줄 곳이 없다. */
  kept?: true
  /** 지금 스크립트를 실행하는 중인지. */
  running: boolean
  ticket?: string
  /** 세션이나 티켓으로 찾은 팀원 이름. */
  who?: string
  /** 공간을 만든 orca 세션. 목록에 나오는 ID다. */
  session?: { hostId: string; sessionId: string }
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

/**
 * 저장한 내 로그인을 아직 쓸 수 없는 이유.
 * locked: 키체인이 열리기를 기다린다. off: 열지 못해 이번에는 로그인을 저장하지 않는다.
 */
export type BrowserLoginState = 'locked' | 'off'
/** 내 탭 전체와 에이전트 공간. */
export type BrowserSnapshot = {
  available: boolean
  pages: BrowserPage[]
  spaces: BrowserSpaceView[]
  login?: BrowserLoginState
}

/** 폰에는 내 탭(pages)과 로그인 상태를 빼고 보낸다. */
export type BrowserServerMessage = { v: 1; type: 'browser.changed' } & BrowserSnapshot

/** 주소 줄에 적은 글. */
export const BrowserAnswer = z.object({ ask: z.string().max(100), allow: z.boolean() }).strict()
/** remote: 맥의 Pitter 창이 아닌 화면에서 가져온다. */
export const BrowserTake = z.object({ remote: z.boolean().optional() }).strict()
export const BrowserReturn = z.object({ saveSite: z.string().max(300).optional() }).strict()
export const BrowserAddress = z.object({ url: z.string().max(8192) }).strict()
