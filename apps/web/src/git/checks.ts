import { flat, noControl, type PullRequest, type ReviewCheck, type ReviewCheckDetails } from '@pitter/protocol'
import type { Translate } from '../i18n/index.js'
import { fenced } from './notes.js'

export type CheckState = 'pass' | 'fail' | 'running' | 'other'

export function stateOf(c: ReviewCheck): CheckState {
  if (c.status !== 'completed' || c.conclusion === 'pending') return 'running'
  if (c.conclusion === 'success') return 'pass'
  if (c.conclusion === 'failure' || c.conclusion === 'timed_out') return 'fail'
  return 'other'
}

/** 지금 커밋의 검사만. 옛 커밋의 결과는 새 검사가 끝났다는 뜻이 아니다. */
export const current = (checks: ReviewCheck[]) => checks.filter((c) => !c.stale)

/** 외부에서 온 주소. 웹 주소가 아니면 링크로 만들지 않는다. */
export const webUrl = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : undefined)

/** 에이전트에게 보낼 출력의 길이. 실패 이유는 보통 끝에 있다. */
const OUTPUT_MAX = 12_000
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

/** 검사 출력을 읽을 글로 모은다. 터미널 색과 제어 문자는 뺀다. */
export function outputOf(d: ReviewCheckDetails): string {
  const parts = [
    d.title,
    d.summary,
    d.text,
    ...d.annotations.map((a) => `${a.path ? `${a.path}${a.line ? `:${a.line}` : ''}: ` : ''}${a.message}`),
    ...d.jobs.flatMap((j) => [
      j.failedSteps.length ? `${j.name}: ${j.failedSteps.join(', ')}` : null,
      // 성공한 작업의 기록은 싣지 않는다.
      j.failedSteps.length || d.jobs.length === 1 ? j.log : null,
    ]),
  ]
  return parts
    .filter((p): p is string => !!p?.trim())
    .join('\n\n')
    .replace(ANSI, '')
    .split('\n')
    .map((l) => noControl(l.replaceAll('\t', '  ')))
    .join('\n')
    .trim()
}

/** 실패한 검사를 맡기는 글. 검사 이름도 외부에서 온 글이라 울타리 안에 넣는다. */
export function checkMessage(t: Translate, pr: PullRequest, c: ReviewCheck, d: ReviewCheckDetails | null): string {
  const out = d ? outputOf(d) : ''
  const cut = out.length > OUTPUT_MAX ? `…\n${out.slice(-OUTPUT_MAX)}` : out
  const url = webUrl(c.url)
  const body = [flat(c.name), url ? flat(url) : '', cut].filter(Boolean).join('\n\n')
  return [t('ci.intro', { n: pr.number }), fenced(body), t('ci.outro')].join('\n\n')
}
