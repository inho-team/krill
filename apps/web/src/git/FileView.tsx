import type { FileContent, GitDiff } from '@krill/protocol'
import { useEffect, useState } from 'react'
import type { KrillClient } from '../api/client.js'
import type { FileTab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

export type DiffLine = { kind: ' ' | '+' | '-'; text: string }

const split = (s: string) => {
  const lines = s.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** 줄 단위 LCS diff. 아주 큰 파일(양쪽 곱이 4백만 줄 칸 초과)은 전체를 지우고 더한 것으로 보인다. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = split(before)
  const b = split(after)
  if (a.length * b.length > 4_000_000)
    return [...a.map((text) => ({ kind: '-' as const, text })), ...b.map((text) => ({ kind: '+' as const, text }))]
  const n = a.length
  const m = b.length
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: ' ', text: a[i]! })
      i++
      j++
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push({ kind: '-', text: a[i++]! })
    else out.push({ kind: '+', text: b[j++]! })
  }
  while (i < n) out.push({ kind: '-', text: a[i++]! })
  while (j < m) out.push({ kind: '+', text: b[j++]! })
  return out
}

const LINE_COLOR = { ' ': 'var(--text3)', '+': 'var(--green)', '-': 'var(--redtext)' } as const
const LINE_BG = { ' ': undefined, '+': 'rgba(127,209,160,.08)', '-': 'rgba(245,154,146,.08)' } as const

/** 가운데 파일 탭: 읽기 전용 내용 또는 변경(diff). */
export function FileView({ client, tab, notify }: { client: KrillClient; tab: FileTab; notify(e: unknown): void }) {
  const { t } = useI18n()
  const [file, setFile] = useState<FileContent | undefined>()
  const [diff, setDiff] = useState<GitDiff | undefined>()
  const staged = tab.diff?.staged
  useEffect(() => {
    let live = true
    const load =
      staged === undefined
        ? client.files.read(tab.hostId, tab.worktreeId, tab.path).then((f) => live && setFile(f))
        : client.git.diff(tab.hostId, tab.worktreeId, tab.path, staged).then((d) => live && setDiff(d))
    load.catch((e: unknown) => live && notify(e))
    return () => {
      live = false
    }
  }, [client, tab.hostId, tab.worktreeId, tab.path, staged, notify])

  const box = {
    flex: 1,
    minWidth: 0,
    overflow: 'auto',
    margin: 0,
    padding: '12px 16px',
    fontSize: 12.5,
    lineHeight: 1.55,
    color: 'var(--text)',
  } as const
  const note = (text: string) => (
    <div style={{ padding: '8px 16px', fontSize: 12, color: 'var(--muted)', borderBottom: '1px solid var(--line)' }}>
      {text}
    </div>
  )
  return (
    <div data-file-view={tab.path} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div
        className="mono"
        style={{
          flex: 'none',
          padding: '8px 16px',
          fontSize: 11.5,
          color: 'var(--muted)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        {tab.path}
        {tab.diff ? ` · ${tab.diff.staged ? t('file.staged') : t('file.working')}` : ` · ${t('file.readOnly')}`}
      </div>
      {file?.truncated && note(t('file.truncated'))}
      {file?.binary && note(t('file.binary'))}
      {diff?.kind === 'binary' && note(diff.tooLarge ? t('file.tooLarge') : t('file.binary'))}
      {file && !file.binary && (
        <pre className="mono" style={box}>
          {file.content}
        </pre>
      )}
      {diff?.kind === 'text' && (
        <pre className="mono" style={box}>
          {diffLines(diff.original, diff.modified).map((l, i) => (
            <div key={i} data-diff={l.kind} style={{ color: LINE_COLOR[l.kind], background: LINE_BG[l.kind] }}>
              {l.kind} {l.text}
            </div>
          ))}
        </pre>
      )}
    </div>
  )
}
