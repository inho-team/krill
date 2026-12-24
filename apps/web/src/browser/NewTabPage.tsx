import type { BrowserServer, BrowserVisit, PullRequest, TreeLink } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { usePitter, type PitterStore, type WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { SiteIcon } from './SiteIcon.js'
import './browser.css'

/** 이 에뮬레이터 프로세스는 포트에 GET을 보내면 멈춘다(orca #42748). */
const QEMU = /^qemu-system-/i
type Found = BrowserServer & { owner?: { worktreeId: string; name: string }; hostId: string }

type Linked = TreeLink & { state?: PullRequest['state'] }

/** 브랜치의 PR과, 워크트리에 연결한 이슈·PR. */
function useLinked(store: PitterStore, at: WorktreeRef | undefined): Linked[] {
  const { client } = store
  const repo = usePitter(store, (s) =>
    s.trees[at?.hostId ?? '']?.find((r) => r.worktrees.some((w) => w.id === at?.worktreeId)),
  )
  const links = repo?.worktrees.find((w) => w.id === at?.worktreeId)?.links ?? []
  const [pr, setPr] = useState<{ of: string; pr: Linked }>()
  const [host, id] = [at?.hostId, at?.worktreeId]
  const git = !!repo && !repo.folderOnly && repo.kind !== 'krill'
  useEffect(() => {
    if (!host || !id || !git) return
    let off = false
    client.review.status(host, id, false).then(
      ({ pr }) => {
        if (off || !pr) return
        const { number, url, title, state } = pr
        setPr({ of: id, pr: { kind: 'pr', key: `#${number}`, url, title, state } })
      },
      () => {},
    )
    return () => {
      off = true
    }
  }, [client, host, id, git])
  const mine = pr && pr.of === id ? pr.pr : undefined
  return mine ? [mine, ...links.filter((l) => l.url !== mine.url)] : links
}

/** 빈 새 탭: 이 컴퓨터와 보고 있는 기기에서 실행 중인 서버와 자주 가는 곳. 구성은 orca의 새 탭 화면을 따른다. */
export function NewTabPage({ store, onOpen }: { store: PitterStore; onOpen(url: string, hostId?: string): void }) {
  const { t } = useI18n()
  const { client } = store
  const local = usePitter(store, (s) => s.hosts.find((h) => h.isLocal)?.id)
  const at = usePitter(store, (s) => s.selectedWorktree)
  const worktree = at?.worktreeId
  const there = usePitter(store, (s) => s.hosts.find((h) => h.id === at?.hostId && !h.isLocal))
  const away = there?.id
  const linked = useLinked(store, at)
  const [servers, setServers] = useState<Found[]>([])
  const [top, setTop] = useState<BrowserVisit[]>([])
  useEffect(() => {
    let off = false
    client.browser.top().then(
      (v) => !off && setTop(v),
      () => {},
    )
    return () => {
      off = true
    }
  }, [client])
  /** 보고 있는 다른 기기의 서버. 제목은 그 기기에 물어야 해서 프로그램 이름을 보인다. */
  const [far, setFar] = useState<Found[]>([])
  useEffect(() => {
    if (!away) return
    let off = false
    client.machine.ports(away).then(
      ({ ports }) => {
        if (off) return
        const mine = ports.filter((p) => p.kind !== 'external' && !QEMU.test(p.process ?? ''))
        const found = mine.map((p): Found => ({
          port: p.port,
          url: `http://localhost:${p.port}/`,
          title: p.process ?? '',
          hostId: away,
          ...(p.owner ? { owner: p.owner } : {}),
        }))
        setFar([...new Map(found.map((s) => [s.port, s])).values()])
      },
      () => {},
    )
    return () => {
      off = true
    }
  }, [client, away])
  useEffect(() => {
    if (!local) return
    let off = false
    const find = async () => {
      const { ports } = await client.machine.ports(local)
      // 다른 앱이 연 포트까지 두드리지 않는다. 워크트리와 컨테이너의 것만 본다.
      const mine = ports.filter((p) => p.kind !== 'external' && !QEMU.test(p.process ?? ''))
      if (!mine.length) return []
      const pages = await client.browser.servers([...new Set(mine.map((p) => p.port))])
      return pages.map((s): Found => {
        const owner = mine.find((p) => p.port === s.port)?.owner
        return { ...s, hostId: local, ...(owner ? { owner } : {}) }
      })
    }
    find().then(
      (list) => !off && setServers(list),
      () => {},
    )
    return () => {
      off = true
    }
  }, [client, local])

  const mine = (s: Found) => Number(s.hostId === at?.hostId) + Number(s.owner?.worktreeId === worktree)
  const rows = [...far.filter((s) => s.hostId === away), ...servers].sort(
    (a, b) => mine(b) - mine(a) || a.port - b.port,
  )
  if (!rows.length && !top.length && !linked.length)
    return (
      <>
        <span>{t('browser.blank')}</span>
        <span style={{ fontSize: 12 }}>{t('browser.loginNote')}</span>
      </>
    )
  return (
    <div className="browser-new">
      {linked.length > 0 && (
        <section aria-label={t('browser.linked')}>
          <h2>{t('browser.linked')}</h2>
          {linked.map((l) => (
            <button key={l.url} type="button" className="server" title={l.url} onClick={() => onOpen(l.url)}>
              <span className="browser-clip">{l.title || URL.parse(l.url)?.host}</span>
              <span className="browser-clip dim">
                {[l.key, l.state && t(`pr.state.${l.state}`)].filter(Boolean).join(' · ')}
              </span>
            </button>
          ))}
        </section>
      )}
      {rows.length > 0 && (
        <section aria-label={t('browser.servers')}>
          <h2>{t('browser.servers')}</h2>
          {rows.map((s) => (
            <button
              key={`${s.hostId} ${s.port}`}
              type="button"
              className="server"
              onClick={() => onOpen(s.url, s.hostId)}
            >
              <span className="browser-clip">{s.title || `localhost:${s.port}`}</span>
              <span className="browser-clip dim">
                {[`localhost:${s.port}`, s.owner?.name, s.hostId === away && there?.name].filter(Boolean).join(' · ')}
              </span>
            </button>
          ))}
        </section>
      )}
      {top.length > 0 && (
        <section aria-label={t('browser.top')}>
          <h2>{t('browser.top')}</h2>
          <div className="tiles">
            {top.map((v) => {
              const name = v.title || (URL.parse(v.url)?.host ?? v.url)
              return (
                <div key={v.url}>
                  <button type="button" title={v.url} onClick={() => onOpen(v.url)}>
                    <SiteIcon api={client.browser} url={v.icon} size={24} />
                    <span className="browser-clip">{name}</span>
                  </button>
                  <button
                    type="button"
                    className="forget"
                    aria-label={t('browser.historyForget', { title: name })}
                    title={t('browser.historyForget', { title: name })}
                    onClick={() =>
                      void client.browser
                        .forget(v.url)
                        .then(() => setTop((all) => all.filter((x) => x.url !== v.url)), store.notify)
                    }
                  >
                    <CloseIcon size={11} />
                  </button>
                </div>
              )
            })}
          </div>
        </section>
      )}
      <p>{t('browser.loginNote')}</p>
    </div>
  )
}
