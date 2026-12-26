import { createContext, useContext } from 'react'
import type { Source } from './link-routing.js'

export type Follow = (e: MouseEvent, url: string, source: Source) => void
/** Ways to open in the Pitter browser. An empty list without an in-app browser. */
export type LinkTab = { label: string; run: (url: string) => void }

export const Links = createContext<Follow | undefined>(undefined)
export const LinkTabs = createContext<LinkTab[]>([])
export const useWebLink = () => useContext(Links)
export const useLinkTabs = () => useContext(LinkTabs)
