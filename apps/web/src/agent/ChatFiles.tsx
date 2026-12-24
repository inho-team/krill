import { Check, Copy, FileText } from 'lucide-react'
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import type { FileTarget } from '../terminal/terminal-files.js'
import { linkClick } from '../terminal/terminal-links.js'
import { remarkChatFiles } from './remark-chat-files.js'

type Action = { target: FileTarget; anchor: HTMLElement }
type Scope = {
  invalidate: () => void
  plugin: ReturnType<typeof remarkChatFiles>
  exists: (path: string, fresh?: boolean) => Promise<boolean>
  select: (action: Action, direct: boolean) => void
}
export const ChatFileScope = createContext<Scope | null>(null)

type Props = { store: PitterStore; hostId: string; worktreeId: string | undefined; children: ReactNode }
export function ChatFiles({ store, hostId, worktreeId, children }: Props) {
  const { t } = useI18n()
  const tree = usePitter(store, (s) => s.trees[hostId])
  const root = useMemo(
    () => tree?.flatMap((r) => r.worktrees).find((w) => w.id === worktreeId)?.rootPath,
    [tree, worktreeId],
  )
  const [popup, setPopup] = useState<Action>()
  const scope = useMemo<Scope | null>(() => {
    if (!worktreeId || worktreeId.startsWith('krill:')) return null
    // 같은 폴더의 파일이 반복되면 한 번만 조회한다. 열 때는 최신 목록으로 다시 확인한다.
    let ticket = 0
    const folders = new Map<string, Promise<Set<string>>>()
    const exists = async (path: string, fresh = false) => {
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
      plugin: remarkChatFiles(root),
      exists,
      select: (action, direct) => {
        const id = ++ticket
        if (!direct) {
          setPopup(action)
          return
        }
        setPopup(undefined)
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
  }, [store, hostId, worktreeId, root, t])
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
        <FileMenu
          action={popup}
          close={() => setPopup(undefined)}
          open={() => scope.select(popup, true)}
          failed={() => store.notify(t('notes.copyFailed'))}
        />
      )}
    </ChatFileScope.Provider>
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
        scope.select({ target, anchor: e.currentTarget }, linkClick(e.nativeEvent))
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

function destination({ path, line, column }: FileTarget) {
  return path + (line ? ':' + line : '') + (column ? ':' + column : '')
}

function FileMenu({
  action,
  open,
  close,
  failed,
}: {
  action: Action
  open: () => void
  close: () => void
  failed: () => void
}) {
  const { t } = useI18n()
  const ref = useRef<HTMLDivElement>(null)
  const [copied, setCopied] = useState(false)
  const label = destination(action.target)
  useLayoutEffect(() => {
    const el = ref.current!
    const { anchor } = action
    el.showPopover()
    const rect = anchor.getBoundingClientRect()
    el.style.left = Math.max(8, Math.min(rect.left, innerWidth - el.offsetWidth - 8)) + 'px'
    el.style.top =
      Math.max(
        8,
        rect.top >= el.offsetHeight + 14
          ? rect.top - el.offsetHeight - 6
          : Math.min(innerHeight - el.offsetHeight - 8, rect.bottom + 6),
      ) + 'px'
    const hide = () => el.hidePopover()
    const scroll = (e: Event) => {
      if (!el.contains(e.target as Node)) hide()
    }
    window.addEventListener('resize', hide)
    document.addEventListener('scroll', scroll, true)
    el.querySelector<HTMLButtonElement>('.chat-file-open')?.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', hide)
      hide()
    }
  }, [action])
  return (
    <div
      ref={ref}
      className="chat-file-menu"
      role="dialog"
      aria-label={label}
      popover="auto"
      onToggle={(e) => {
        if (!e.currentTarget.matches(':popover-open')) close()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
          action.anchor.focus({ preventScroll: true })
        }
      }}
    >
      <div>
        <span className="mono" title={label}>
          {label}
        </span>
        <button
          type="button"
          aria-label={t(copied ? 'agent.code.copied' : 'agent.copyPath')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(action.target.path)
              setCopied(true)
            } catch {
              failed()
            }
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
      <button type="button" className="chat-file-open" onClick={open}>
        <FileText size={15} />
        {t('agent.openFile')}
      </button>
    </div>
  )
}
