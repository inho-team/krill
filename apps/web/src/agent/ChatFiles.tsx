import { destination, linkAction, LinkMenu, type LinkAction } from './LinkMenu.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import type { FileTarget } from '../terminal/terminal-files.js'
import { linkClick, browserUrl, openBrowserUrl } from '../terminal/terminal-links.js'
import { remarkChatFiles } from './remark-chat-files.js'

type Scope = {
  invalidate: () => void
  plugin: ReturnType<typeof remarkChatFiles> | undefined
  exists: (path: string, fresh?: boolean) => Promise<boolean>
  select: (action: LinkAction, direct: boolean) => void
}
export const ChatFileScope = createContext<Scope | null>(null)

type Props = { store: PitterStore; hostId: string; worktreeId: string | undefined; children: ReactNode }
export function ChatFiles({ store, hostId, worktreeId, children }: Props) {
  const { t } = useI18n()
  const {
    settings: { terminalLinkClickBehavior: behavior },
  } = usePitterSettings()
  const tree = usePitter(store, (s) => s.trees[hostId])
  const root = useMemo(
    () => tree?.flatMap((r) => r.worktrees).find((w) => w.id === worktreeId)?.rootPath,
    [tree, worktreeId],
  )
  const [popup, setPopup] = useState<LinkAction>()
  const scope = useMemo<Scope | null>(() => {
    const local = worktreeId && !worktreeId.startsWith('krill:')
    // Queries once when files in the same folder repeat. Opening checks again against the latest list.
    let ticket = 0
    const folders = new Map<string, Promise<Set<string>>>()
    const exists = async (path: string, fresh = false) => {
      if (!local) return false
      const slash = path.lastIndexOf('/')
      const dir = slash < 0 ? '' : path.slice(0, slash)
      let result = folders.get(dir)
      if (!result || fresh) {
        if (!result && !fresh && folders.size >= 64) return false
        result = store.client.files
          .list(hostId, worktreeId, dir)
          .then((entries) => new Set(entries.filter((f) => !f.dir && !f.link).map((f) => f.name)))
          .catch(() => new Set<string>())
        if (folders.has(dir) || folders.size < 64) folders.set(dir, result)
      }
      return (await result).has(path.slice(slash + 1))
    }
    return {
      invalidate: () => {
        ticket++
      },
      plugin: local ? remarkChatFiles(root) : undefined,
      exists,
      select: (action, direct) => {
        const id = ++ticket
        if (!direct && behavior === 'none') return
        if (!direct && behavior !== 'open') {
          setPopup(action)
          return
        }
        setPopup(undefined)
        if (typeof action.target === 'string') {
          openBrowserUrl(action.target)
          return
        }
        if (!local) return
        const tab = store.get().activeTabId
        const { path, line, column } = action.target
        void exists(path, true).then((found) => {
          if (id !== ticket || tab !== store.get().activeTabId || !action.anchor.isConnected) return
          if (!found) {
            store.notify(t('agent.fileUnavailable'))
            return
          }
          store.openFile({ hostId, worktreeId }, path, undefined, line, column)
        })
      },
    }
  }, [store, hostId, worktreeId, root, t, behavior])
  useLayoutEffect(
    () => () => {
      scope?.invalidate()
      setPopup(undefined)
    },
    [scope],
  )
  return (
    <ChatFileScope.Provider value={scope}>
      {children}
      {popup && scope && (
        <LinkMenu
          action={popup}
          close={() => setPopup(undefined)}
          open={() => scope.select(popup, true)}
          failed={() => store.notify(t('notes.copyFailed'))}
        />
      )}
    </ChatFileScope.Provider>
  )
}

export function ChatWebLink({ href, children }: { href: string; children: ReactNode }) {
  const scope = useContext(ChatFileScope)
  const url = browserUrl(href)
  if (!url) return <>{children}</>
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        if (!scope || e.button !== 0 || e.altKey || e.shiftKey) return
        e.preventDefault()
        e.stopPropagation()
        scope.select(linkAction(url, e.currentTarget, e.nativeEvent), linkClick(e.nativeEvent))
      }}
    >
      {children}
    </a>
  )
}

export function ChatFile({
  target,
  detected,
  children,
}: {
  target: FileTarget
  detected: boolean
  children: ReactNode
}) {
  const scope = useContext(ChatFileScope)
  const ref = useRef<HTMLSpanElement>(null)
  const [verified, setVerified] = useState<{ scope: Scope; path: string }>()
  const { path } = target
  useEffect(() => {
    if (!scope || !detected || !ref.current) return
    let live = true
    const check = () =>
      void scope.exists(path).then((ok) => {
        if (live && ok) setVerified({ scope, path })
      })
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => {
            if (!entries.some((e) => e.isIntersecting)) return
            observer?.disconnect()
            check()
          })
    if (observer) observer.observe(ref.current)
    else check()
    return () => {
      live = false
      observer?.disconnect()
    }
  }, [scope, path, detected])
  if (!scope || (detected && (verified?.scope !== scope || verified.path !== path)))
    return <span ref={ref}>{children}</span>
  return (
    <span
      ref={ref}
      role="link"
      tabIndex={0}
      className="chat-file-link"
      aria-haspopup="dialog"
      title={destination(target)}
      onClick={(e) => {
        if (e.button !== 0 || e.altKey || !window.getSelection()?.isCollapsed) return
        e.stopPropagation()
        scope.select(linkAction(target, e.currentTarget, e.nativeEvent), linkClick(e.nativeEvent))
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          e.stopPropagation()
          scope.select({ target, anchor: e.currentTarget }, e.ctrlKey || e.metaKey)
        }
      }}
    >
      {children}
    </span>
  )
}
