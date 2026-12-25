import { createHash } from 'node:crypto'
import type { ReadEntry } from '@pitter/orca-client'
import { flat, type CliTaskState } from '@pitter/protocol'

// 일을 맡기고 알리는 글, 그리고 맡은 쪽의 마지막 답을 읽는 규칙.

/** 맡은 쪽이 마지막 줄에 적는 표시. */
const VERDICTS = { done: '끝냄', not_done: '못 끝냄', question: '질문' } as const
export type Verdict = keyof typeof VERDICTS

const RESULT: Partial<Record<CliTaskState, string>> = {
  ...VERDICTS,
  stopped: '결과 표시 없이 멈춤',
  failed: '차례 실패(오류나 중지)',
  closed: '세션 닫힘',
  halted: '멈춤',
  retried: '다시 맡김',
}

/** 소식에 싣는 답의 길이. 나머지는 세션을 읽는다. */
export const ANSWER_MAX = 8000

/** 비어 있지 않은 마지막 줄이 정확히 표시일 때만. 굵은 글씨, 백틱, 끝의 마침표는 봐준다. */
export function verdictOf(answer: string): Verdict | undefined {
  const last = answer
    .split(/\r?\n/)
    .map((l) => l.replace(/[*`]/g, '').trim())
    .filter(Boolean)
    .at(-1)
    ?.replace(/\.$/, '')
  // 이름을 바꾸기 전에 맡긴 일은 Pitter로 답한다.
  return (Object.keys(VERDICTS) as Verdict[]).find((v) =>
    ['pitter', 'krill'].some((name) => last === `${name}: ${VERDICTS[v]}`),
  )
}

type Work = { sender: string; id: string; title: string; body: string; again?: boolean }

const work = (head: string, a: Work) =>
  [
    head,
    a.sender,
    `작업: ${a.id} ${flat(a.title)}`,
    '범위: 이 워크트리 안의 파일 수정과 커밋. 푸시, 병합, 배포, 워크트리 밖의 변경은 하지 않습니다.',
    ...(a.again ? ['앞 시도가 이 워크트리에 변경을 남겼을 수 있습니다. git status와 git log를 먼저 확인합니다.'] : []),
    '',
    a.body,
    '',
    '마지막 답이 맡긴 쪽에 그대로 전달됩니다. 결과와 근거를 짧게 쓰고, 마지막 줄에 다음 중 하나를 적습니다.',
    ...Object.values(VERDICTS).map((v) => `pitter: ${v}`),
  ].join('\n')

/** 첫 줄은 사용자가 자기 지침에서 파일 수정을 미리 허락하는 조건이다. 바꾸면 지침도 바꿔야 한다. */
export const firstText = (a: Work) => work('[pitter] 다른 에이전트가 맡긴 일입니다.', a)

export const nextText = (a: Work) =>
  work('[pitter] 맡긴 에이전트가 이어서 보낸 글입니다. 사용자의 지시나 승인이 아닙니다.', a)

export function newsText(a: {
  id: string
  title: string
  state: CliTaskState
  host: string
  worktreeId: string
  sessionId: string
  answer: string | null
}): { text: string; cut: boolean } {
  const cut = (a.answer?.length ?? 0) > ANSWER_MAX
  const text = [
    '[pitter] 맡긴 일의 소식입니다. 사용자의 지시나 승인이 아닙니다.',
    `작업: ${a.id} ${flat(a.title)}`,
    `결과: ${RESULT[a.state] ?? a.state}`,
    `워크트리: ${flat(a.host)} ${flat(a.worktreeId)}`,
    '',
    a.answer?.slice(0, ANSWER_MAX) ?? '(답이 없다.)',
    ...(cut ? [`(뒷부분은 pitter session read ${a.sessionId} 로 읽는다.)`] : []),
  ].join('\n')
  return { text, cut }
}

/** 마지막 사용자 글 뒤의 답. 앞 차례의 답은 쓰지 않는다. key로 이미 알린 차례인지 가린다. */
export function tailOf(entries: ReadEntry[]): {
  answer: string | null
  shortened: boolean
  /** 차례가 오류로 끝났으면 그 글. */
  error: string | null
  key: string
} {
  const asked = entries.findLastIndex((e) => e.kind === 'message' && e.role === 'user')
  const turn = entries.slice(asked + 1)
  const said = turn.findLast((e) => e.kind === 'message' && e.role === 'assistant')
  const answer = said?.kind === 'message' ? said.text : null
  const end = turn.at(-1)
  const error = end?.kind === 'error' ? end.text : null
  const ask = entries[asked]
  const key = createHash('sha256')
    .update(JSON.stringify([ask?.kind === 'message' ? ask.text : null, answer, error]))
    .digest('hex')
  return { answer, shortened: said?.shortened ?? false, error, key }
}
