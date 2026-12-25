import { t } from '../i18n'
import type { Lists } from '../state/lists'
import { assistantBot } from '../state/views'

/** 비서를 부르는 이름. 사용자가 이름을 짓지 않았으면 화면 언어로 비서라고 한다. */
export const assistantName = (l: Lists): string => assistantBot(l).name ?? t('bots.assistant')
