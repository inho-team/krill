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

/** Only checks for the current commit. Results for an old commit do not mean the new checks finished. */
export const current = (checks: ReviewCheck[]) => checks.filter((c) => !c.stale)

/** An address from outside. Not made into a link unless it is a web address. */
export const webUrl = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : undefined)

/** The length of output to send to an agent. The reason for a failure is usually at the end. */
const OUTPUT_MAX = 12_000
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

/** Collects check output as readable text. Removes terminal colors and control characters. */
export function outputOf(d: ReviewCheckDetails): string {
  const parts = [
    d.title,
    d.summary,
    d.text,
    ...d.annotations.map((a) => `${a.path ? `${a.path}${a.line ? `:${a.line}` : ''}: ` : ''}${a.message}`),
    ...d.jobs.flatMap((j) => [
      j.failedSteps.length ? `${j.name}: ${j.failedSteps.join(', ')}` : null,
      // Logs of successful jobs are not included.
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

/** The text that hands over a failed check. The check name also comes from outside, so it goes inside the fence. */
export function checkMessage(t: Translate, pr: PullRequest, c: ReviewCheck, d: ReviewCheckDetails | null): string {
  const out = d ? outputOf(d) : ''
  const cut = out.length > OUTPUT_MAX ? `…\n${out.slice(-OUTPUT_MAX)}` : out
  const url = webUrl(c.url)
  const body = [flat(c.name), url ? flat(url) : '', cut].filter(Boolean).join('\n\n')
  return [t('ci.intro', { n: pr.number }), fenced(body), t('ci.outro')].join('\n\n')
}
