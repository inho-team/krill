import type { WorkflowNode } from '@pitter/protocol'
import type { Translate } from '../i18n/index.js'

// 서버는 이 문자열로 일정과 실행을 연결한다. 화면에서만 시작 이유를 번역한다.
export function triggerLabel(t: Translate, trigger: string) {
  if (trigger.startsWith('Calendar ')) return t('wf.calendarRun')
  if (trigger === 'Manual run') return t('wf.kind.trigger.manual')
  if (/^Daily \d\d:\d\d$/.test(trigger)) return t('wf.dailyRun', { time: trigger.slice(6) })
  return trigger
}

// human.ask의 사용자가 쓴 선택지나 엔진에 돌려줄 값은 바꾸지 않는다.
export function branchLabel(t: Translate, node: WorkflowNode | undefined, value: string) {
  if (node?.kind !== 'human.check') return value
  if (value === 'Approve') return t('wf.approve')
  if (value === 'Reject') return t('wf.reject')
  return value
}
