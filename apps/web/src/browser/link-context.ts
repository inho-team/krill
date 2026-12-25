import { createContext, useContext } from 'react'
import type { Source } from './link-routing.js'

export type Follow = (e: MouseEvent, url: string, source: Source) => void
/** Pitter 브라우저에서 여는 방법. 앱 안 브라우저가 없으면 빈 목록이다. */
export type LinkTab = { label: string; run: (url: string) => void }

export const Links = createContext<Follow | undefined>(undefined)
export const LinkTabs = createContext<LinkTab[]>([])
export const useWebLink = () => useContext(Links)
export const useLinkTabs = () => useContext(LinkTabs)
