import * as z from 'zod'
import type { BrowserAsk } from './browser.js'
import type { ComputerAsk } from './computer.js'
import type { PitterSettings } from './settings.js'

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/

/** 폰이 보내는 푸시 구독(PushSubscription.toJSON()과 기기 언어). */
export const PushSubscribeInput = z
  .object({
    endpoint: z
      .string()
      .max(2048)
      .url()
      .refine((u) => u.startsWith('https://'), 'https 주소만 받는다'),
    keys: z.object({ p256dh: z.string().max(200).regex(B64URL), auth: z.string().max(100).regex(B64URL) }).strict(),
    lang: z.enum(['en', 'ko']),
  })
  .strict()
export type PushSubscribeInput = z.infer<typeof PushSubscribeInput>

/** 이 기기의 푸시 상태. publicKey는 VAPID 공개키(base64url). */
export type PushStatus = { publicKey: string; subscribed: boolean }

export type AlertKind = 'needsYou' | 'workDone' | 'inbox' | 'pushPr' | 'bell' | 'alert80' | 'phone' | 'test'

/** 알림 하나. tag가 같은 알림은 폰에서 하나로 겹친다. */
export type Alert = {
  kind: AlertKind
  name?: string
  detail?: string
  tag: string
  /** 답이 필요한 브라우저 공간. 누르면 그 공간을 연다. */
  space?: string
  /** 앱 조작을 부탁한 채팅. 누르면 그 채팅을 연다. */
  chat?: { hostId: string; sessionId: string }
  /** 부탁한 일. detail은 handoff면 이유, login·permission이면 사이트, use·front면 앱과 기기다. */
  ask?: BrowserAsk['kind'] | ComputerAsk['kind']
}

/** 방해 금지 시간(지역 시각 23:00–08:00). */
export function quietHour(date: Date): boolean {
  const h = date.getHours()
  return h >= 23 || h < 8
}

/** 설정으로 이 알림을 보내도 되는지. Phone alert 노드와 시험은 항목 설정과 무관하다. */
export function alertAllowed(s: PitterSettings, kind: AlertKind, date: Date): boolean {
  if (kind === 'test') return true
  if (s.notify.dnd && quietHour(date)) return false
  switch (kind) {
    case 'needsYou':
    case 'workDone':
    case 'inbox':
    case 'pushPr':
    case 'bell':
      return s.notify[kind]
    case 'alert80':
      return s.usage.alert80
    case 'phone':
      return true
  }
}

type Text = { title: string; body: string }
const ASK: Record<'en' | 'ko', Partial<Record<NonNullable<Alert['ask']>, (detail: string) => string>>> = {
  en: {
    login: (d) => `Wants to use your ${d} sign-in.`,
    permission: (d) => `${d} is asking for a browser permission.`,
    use: (d) => `Wants to control ${d}.`,
    front: (d) => `Wants to bring ${d} to the front for a moment.`,
  },
  ko: {
    login: (d) => `${d} 로그인을 쓰고 싶어 해요.`,
    permission: (d) => `${d}에서 브라우저 권한을 요청했어요.`,
    use: (d) => `${d} 앱을 조작하고 싶어 해요.`,
    front: (d) => `${d} 창을 잠깐 앞으로 가져오고 싶어 해요.`,
  },
}
const asked = (lang: 'en' | 'ko', { ask, detail }: Alert) => ask && ASK[lang][ask]?.(detail ?? '')
const TEXT: Record<'en' | 'ko', Record<AlertKind, (a: Alert) => Text>> = {
  en: {
    needsYou: (a) => ({
      title: `${a.name ?? 'An agent'} needs you`,
      body: asked('en', a) || a.detail || 'Open Pitter to answer.',
    }),
    workDone: (a) => ({ title: `${a.name ?? 'An agent'} finished`, body: a.detail || 'The work is done.' }),
    inbox: (a) => ({ title: 'Approval needed', body: a.detail || a.name || 'A workflow is waiting for you.' }),
    pushPr: (a) => ({ title: `${a.name ?? 'Workflow'}: pushed`, body: a.detail || 'A push or PR step finished.' }),
    bell: (a) => ({
      title: a.name ? `Bell in ${a.name}` : 'Terminal bell',
      body: a.detail || 'A terminal wants your attention.',
    }),
    alert80: (a) => ({ title: 'Usage at 80%', body: a.detail || a.name || 'A limit is almost used up.' }),
    phone: (a) => ({ title: a.name || 'Pitter', body: a.detail || 'Workflow alert' }),
    test: () => ({ title: 'Pitter', body: 'Notifications are working.' }),
  },
  ko: {
    needsYou: (a) => ({
      title: a.name ? `${a.name} 님이 기다려요` : '에이전트가 기다려요',
      body: asked('ko', a) || a.detail || 'Pitter를 열어 답해 주세요.',
    }),
    workDone: (a) => ({
      title: a.name ? `${a.name} 님이 일을 마쳤어요` : '일을 마쳤어요',
      body: a.detail || '작업이 끝났어요.',
    }),
    inbox: (a) => ({ title: '승인이 필요해요', body: a.detail || a.name || '워크플로우가 기다리고 있어요.' }),
    pushPr: (a) => ({
      title: `${a.name ?? '워크플로우'}: 올렸어요`,
      body: a.detail || 'push 또는 PR 단계가 끝났어요.',
    }),
    bell: (a) => ({
      title: a.name ? `${a.name}에서 벨이 울렸어요` : '터미널 벨이 울렸어요',
      body: a.detail || '터미널을 확인해 주세요.',
    }),
    alert80: (a) => ({ title: '사용량 80%', body: a.detail || a.name || '한도에 거의 닿았어요.' }),
    phone: (a) => ({ title: a.name || 'Pitter', body: a.detail || '워크플로우 알림' }),
    test: () => ({ title: 'Pitter', body: '알림이 잘 와요.' }),
  },
}

/** 알림 제목과 본문(기기 언어). */
export function alertText(lang: 'en' | 'ko', a: Alert): Text {
  return TEXT[lang][a.kind](a)
}
