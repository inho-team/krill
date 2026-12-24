import {
  mcpCatalog,
  mcpCategories,
  mcpCatalogUrl,
  type CatalogEntry,
  type McpCategory,
} from '@pitter/orca-client/mcp-catalog'
import { McpOperation, type ToolData } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
type Page = Extract<ToolData, { page: 'mcp' }>
type Item = Page['items'][number]
type Filter = 'all' | 'mine' | McpCategory
const lines: Record<string, string> = {
  github: '이슈와 풀 리퀘스트를 확인하고 코드를 검색합니다.',
  vercel: '배포 상태와 로그를 확인합니다.',
  sentry: '오류와 관련 이벤트를 살펴봅니다.',
  datadog: '로그, 지표와 모니터를 검색합니다.',
  posthog: '제품 분석 데이터와 기능 플래그를 조회합니다.',
  cloudflare: 'Workers와 DNS 등 계정 리소스를 관리합니다.',
  supabase: '데이터베이스를 조회하고 프로젝트를 관리합니다.',
  neon: 'SQL을 실행하고 Postgres 브랜치를 관리합니다.',
  netlify: '사이트를 배포하고 빌드를 확인합니다.',
  gitlab: '이슈와 병합 요청을 조회하고 수정합니다.',
  context7: '라이브러리의 최신 문서와 예제를 찾습니다.',
  linear: '이슈와 프로젝트를 조회하고 수정합니다.',
  atlassian: 'Jira 이슈와 Confluence 페이지를 확인합니다.',
  notion: '페이지를 검색하고 편집합니다.',
  stripe: '결제, 고객과 구독 정보를 조회합니다.',
  clickup: '작업, 목록과 문서를 관리합니다.',
  airtable: '베이스, 테이블과 레코드를 조회하고 수정합니다.',
  todoist: '작업을 추가하고 정렬하거나 완료합니다.',
  zapier: 'Zapier에 연결한 앱에서 작업을 실행합니다.',
  granola: '회의 메모와 녹취록을 검색합니다.',
  intercom: '대화, 연락처와 도움말을 검색합니다.',
}
const places: Record<string, string> = {
  'US East': '미국 동부',
  'US West': '미국 서부',
  'US Central': '미국 중부',
  Europe: '유럽',
  Japan: '일본',
  Australia: '호주',
  'United Kingdom': '영국',
  'United States': '미국',
}
const groups = mcpCategories.filter((c) => mcpCatalog.some((e) => e.category === c))
const ordered = groups.flatMap((c) => mcpCatalog.filter((e) => e.category === c))
export function McpCatalogPanel({
  page,
  client,
  id,
  close,
}: {
  page: Page
  client: PitterClient['settings']
  id: string
  close: (page?: Page, focus?: Item, custom?: boolean) => void
}) {
  const { t, lang } = useI18n()
  const [filter, select] = useState<Filter>('all')
  const [query, search] = useState('')
  const [entry, choose] = useState<CatalogEntry>()
  const [name, rename] = useState('')
  const [site, region] = useState('')
  const [credential, token] = useState('')
  const [workspace, pick] = useState('')
  const [scope, load] = useState<Page['catalogProjects']>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  useEffect(() => {
    if (!entry) return
    let live = true
    client.changeTool(id, { kind: 'mcpManage', action: { op: 'catalog' } }).then(
      (next) => {
        if (live) load(next.page === 'mcp' ? (next.catalogProjects ?? null) : null)
      },
      () => {
        if (live) load(null)
      },
    )
    return () => {
      live = false
    }
  }, [client, id, entry])
  const line = (e: CatalogEntry) => (lang === 'ko' ? (lines[e.id] ?? e.line) : e.line)
  const url = entry ? mcpCatalogUrl(entry, site) : null
  const conflict = page.items.some((i) => i.name === name.trim())
  async function add() {
    if (!entry || busy || !url || conflict) return
    const parsed = McpOperation.safeParse({
      op: 'catalogAdd',
      name: name.trim(),
      entry: entry.id,
      site: site || undefined,
      credential: entry.headers ? credential : undefined,
      workspace: workspace || undefined,
    })
    if (!parsed.success) {
      fail(t('settings.mcpInvalid'))
      return
    }
    wait(true)
    fail('')
    try {
      const next = await client.changeTool(id, { kind: 'mcpManage', action: parsed.data })
      if (next.page !== 'mcp') throw new Error('page')
      close(
        next,
        next.items.find((i) => i.name === name.trim()),
      )
    } catch {
      fail(t('settings.mcpError'))
    } finally {
      token('')
      wait(false)
    }
  }
  const v = entry?.variable
  if (entry)
    return (
      <section className="quick-editor mcp-manager">
        <fieldset disabled={busy}>
          <strong>{entry.name}</strong>
          <div>{line(entry)}</div>
          <label>
            {t('settings.mcpName')}
            <input value={name} maxLength={64} onChange={(e) => rename(e.target.value)} />
          </label>
          {conflict && <div role="alert">{t('settings.mcpConflict')}</div>}
          {v &&
            ('choices' in v ? (
              <label>
                {t('settings.mcpSite')}
                <select
                  aria-label={t('settings.mcpSite')}
                  value={site || v.default}
                  onChange={(e) => region(e.target.value)}
                >
                  {v.choices.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.name} · {lang === 'ko' ? (places[c.place] ?? c.place) : c.place}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <label>
                  {t('settings.mcpGitlab')}
                  <input
                    autoComplete="off"
                    spellCheck={false}
                    value={site}
                    placeholder={v.placeholder}
                    onChange={(e) => region(e.target.value)}
                  />
                </label>
                <small>{t('settings.mcpGitlabHint')}</small>
              </>
            ))}
          {entry.headers && (
            <>
              <label>
                {t('settings.mcpToken')}
                <input
                  type="password"
                  autoComplete="new-password"
                  value={credential}
                  onChange={(e) => token(e.target.value)}
                />
              </label>
              <small>{t('settings.mcpTokenHint')}</small>
            </>
          )}
          {entry.signIn === 'browser' && <small>{t('settings.mcpAfter')}</small>}
          {url ? (
            <div>
              {t('settings.mcpDestination')} · <bdi>{url}</bdi>
            </div>
          ) : (
            <div role="alert">{t('settings.mcpBadHost')}</div>
          )}
          <label>
            {t('settings.mcpScope')}
            <select
              aria-label={t('settings.mcpScope')}
              disabled={scope === undefined}
              value={workspace}
              onChange={(e) => pick(e.target.value)}
            >
              <option value="">{t('settings.mcpAll')}</option>
              {scope?.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          {scope === null && <small>{t('settings.mcpMissing')}</small>}
          {error && <div role="alert">{error}</div>}
          <div className="cleanup-actions">
            <button
              onClick={() => {
                choose(undefined)
                token('')
                fail('')
              }}
            >
              {t('settings.quickBack')}
            </button>
            <button
              disabled={
                !url || conflict || !name.trim() || scope === undefined || (!!entry.headers && !credential.trim())
              }
              onClick={() => void add()}
            >
              {t('settings.mcpCreate')}
            </button>
          </div>
        </fieldset>
      </section>
    )
  const labels = {
    all: t('settings.mcpEvery'),
    mine: t('settings.mcpInstalled'),
    coding: t('settings.mcpCoding'),
    monitoring: t('settings.mcpMonitoring'),
    chat: t('settings.mcpChat'),
    docs: t('settings.mcpDocs'),
    more: t('settings.mcpMore'),
  }
  const filters: Filter[] = ['all', ...groups, 'mine']
  const q = query.trim().toLowerCase()
  const matches = ordered.filter(
    (e) =>
      (filter === 'all' || filter === e.category) &&
      [e.name, e.line, line(e), e.id, e.url].join(' ').toLowerCase().includes(q),
  )
  const mine = page.items.filter((i) => i.name.toLowerCase().includes(q))
  return (
    <section className="quick-editor mcp-manager">
      <fieldset>
        <div className="cleanup-actions">
          <button onClick={() => close()}>{t('settings.quickBack')}</button>
          <strong>{t('settings.mcpCatalog')}</strong>
          <button onClick={() => close(undefined, undefined, true)}>{t('settings.mcpCustom')}</button>
        </div>
        <input
          type="search"
          aria-label={t('settings.mcpBrowse')}
          placeholder={t('settings.mcpBrowse')}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <div className="cleanup-actions mcp-filters">
          {filters.map((c) => (
            <button key={c} aria-pressed={filter === c} onClick={() => select(c)}>
              {labels[c]}
            </button>
          ))}
        </div>
        {!(filter === 'mine' ? mine : matches).length && <p>{t('settings.mcpNoResults')}</p>}
        <div className="prefs-list mcp-entries">
          {filter === 'mine'
            ? mine.map((i) => (
                <div className="quick-row" key={i.id}>
                  <div>
                    <strong>{i.name}</strong>
                  </div>
                  <button onClick={() => close(undefined, i)}>{t('settings.mcpManage')}</button>
                </div>
              ))
            : matches.map((e) => {
                const existing = page.items.find((i) => i.catalogId === e.id || i.name === e.id)
                return (
                  <div className="quick-row" key={e.id}>
                    <div>
                      <strong>{e.name}</strong>
                      <small>{line(e)}</small>
                    </div>
                    <button
                      aria-label={e.name + ' · ' + t(existing ? 'settings.mcpManage' : 'settings.mcpChoose')}
                      onClick={() => {
                        if (existing) {
                          close(undefined, existing)
                          return
                        }
                        load(undefined)
                        rename(e.id)
                        region('')
                        pick('')
                        choose(e)
                      }}
                    >
                      {t(existing ? 'settings.mcpManage' : 'settings.mcpChoose')}
                    </button>
                  </div>
                )
              })}
        </div>
      </fieldset>
    </section>
  )
}
