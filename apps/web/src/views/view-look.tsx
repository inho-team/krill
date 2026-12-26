import type { ViewName } from '../api/store.js'
import { BookIcon, CalendarIcon, FilmIcon, KanbanIcon, MailIcon, WorkIcon } from '../theme/icons.js'

/** 작업 화면의 이름과 그림. + 메뉴, 빠른 이동, 탭이 같은 것을 쓴다. 메뉴에 보이는 순서다. */
export const VIEWS = {
  work: { title: 'work.title', Icon: WorkIcon },
  board: { title: 'ticket.board', Icon: KanbanIcon },
  calendar: { title: 'cal.title', Icon: CalendarIcon },
  mail: { title: 'mail.title', Icon: MailIcon },
  videos: { title: 'video.title', Icon: FilmIcon },
  knowledge: { title: 'knowledge.title', Icon: BookIcon },
} as const satisfies Record<ViewName, unknown>
export const VIEW_NAMES = Object.keys(VIEWS) as ViewName[]
