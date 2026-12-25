import { useMemo, useState, type ReactNode } from 'react'
import type { GitChange } from '@pitter/protocol'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { useI18n } from '../i18n/index.js'
import { ChevronDown } from '../theme/icons.js'

type Folder<T> = { dirs: Map<string, Folder<T>>; files: T[] }
function folder<T>(): Folder<T> {
  return { dirs: new Map(), files: [] }
}

function indexPaths<T extends { path: string }>(files: T[]) {
  const root = folder<T>()
  for (const file of files) {
    let dir = root
    for (const segment of file.path.split('/').slice(0, -1)) {
      let child = dir.dirs.get(segment)
      if (!child) {
        child = folder<T>()
        dir.dirs.set(segment, child)
      }
      dir = child
    }
    dir.files.push(file)
  }
  return root
}

export function ChangeList<T extends { path: string }>({
  files,
  touch,
  children,
}: {
  files: T[]
  touch?: boolean | undefined
  children: (file: T, tree: boolean) => ReactNode
}) {
  const tree = usePitterSettings().settings.sourceControlViewMode === 'tree'
  const [closed, setClosed] = useState(new Set<string>())
  const root = useMemo(() => (tree ? indexPaths(files) : undefined), [tree, files])
  if (!root) return <>{files.map((file) => children(file, false))}</>
  function rows(dir: Folder<T>, prefix: string, depth: number): ReactNode {
    const paddingLeft = Math.min(depth, 6) * (touch ? 10 : 12)
    return (
      <>
        {[...dir.dirs.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([name, child]) => {
            const path = prefix + name
            const expanded = !closed.has(path)
            return (
              <div key={'dir:' + path}>
                <button
                  type="button"
                  className="mono"
                  data-change-dir={path}
                  aria-label={path}
                  aria-expanded={expanded}
                  title={path}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    paddingLeft,
                    width: '100%',
                    fontSize: 12,
                    minHeight: touch ? 44 : 30,
                    color: 'var(--text3)',
                  }}
                  onClick={() =>
                    setClosed((old) => {
                      const next = new Set(old)
                      if (next.has(path)) next.delete(path)
                      else next.add(path)
                      return next
                    })
                  }
                >
                  <ChevronDown size={14} style={{ flex: 'none', transform: expanded ? 'none' : 'rotate(-90deg)' }} />
                  <span style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{name}</span>
                </button>
                {expanded && rows(child, path + '/', depth + 1)}
              </div>
            )
          })}
        {dir.files.map((file) => (
          <div key={'file:' + file.path} style={{ paddingLeft }}>
            {children(file, true)}
          </div>
        ))}
      </>
    )
  }
  return rows(root, '', 0)
}

export function ChangeGroups({
  changes,
  touch,
  children,
}: {
  changes: GitChange[]
  touch?: boolean | undefined
  children: (file: GitChange, tree: boolean) => ReactNode
}) {
  const { t } = useI18n()
  const first = usePitterSettings().settings.sourceControlGroupOrder === 'staged-first'
  return (
    <>
      {[first, !first].map((staged) => {
        const files = changes.filter((c) => (c.area === 'staged') === staged)
        if (!files.length) return null
        const area = staged ? 'staged' : 'unstaged'
        return (
          <section key={area} data-area={area}>
            <h4 style={{ fontSize: 11, color: 'var(--muted)', margin: '6px 0' }}>
              {t(staged ? 'panel.staged' : 'panel.unstaged')} · {files.length}
            </h4>
            <ChangeList files={files} touch={touch}>
              {children}
            </ChangeList>
          </section>
        )
      })}
    </>
  )
}
