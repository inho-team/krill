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

/** 내 탭 전체. 에이전트 공간은 담지 않는다. */
export type BrowserSnapshot = { available: boolean; pages: BrowserPage[] }

/** 로컬 창에만 보낸다(폰에는 내 탭을 보내지 않는다). */
export type BrowserServerMessage = { v: 1; type: 'browser.changed' } & BrowserSnapshot

/** 주소 줄에 적은 글. */
export const BrowserAddress = z.object({ url: z.string().max(8192) }).strict()
