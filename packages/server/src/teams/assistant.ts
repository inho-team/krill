import { randomUUID } from 'node:crypto'
import {
  ASSISTANT_RULES,
  composeFirstMessage,
  DEFAULT_ASSISTANT,
  type AssistantBinding,
  type AssistantBot,
  type AssistantPatch,
} from '@pitter/protocol'
import type { Store } from '../storage/store.js'

type Storage = Pick<Store, 'assistant' | 'assistantHome' | 'getSetting' | 'setSetting'>
const PROFILE = 'assistant.profile'
const PAST = 'assistant.past'
/** 다시 열 수 있게 기억하는 앞 대화의 수. */
const PAST_LIMIT = 20

/** 로컬 창과 등록 기기가 공유하는 비서 한 명. 팀이나 작업 탭의 수명과 무관하다. */
export class Assistant {
  private busy = false
  private readonly name: string
  private binding: AssistantBinding | undefined
  private profile: AssistantBot
  private before: AssistantBinding[]
  constructor(
    private store: Storage,
    private changed: () => void,
  ) {
    this.binding = store.assistant.list()[0] as AssistantBinding | undefined
    this.name = (store.assistantHome.list()[0] as string | undefined) ?? 'krill-assistant-' + randomUUID()
    // 저장한 뒤에 생긴 칸은 기본값으로 채운다. 모델과 강도는 비운 것도 고른 값이라 저장한 대로 둔다.
    const { model: _m, effort: _e, ...base } = DEFAULT_ASSISTANT
    const saved = store.getSetting<AssistantBot | null>(PROFILE, null)
    this.profile = saved ? { ...base, ...saved } : DEFAULT_ASSISTANT
    this.before = store.getSetting<AssistantBinding[]>(PAST, [])
  }
  get session() {
    return this.binding
  }
  get bot() {
    return this.profile
  }
  get past() {
    return this.before
  }
  /** 설정을 고친다. 열려 있는 대화는 그대로 두고, 다음에 시작하는 대화부터 쓴다. */
  patch({ personality, model, effort, ...rest }: AssistantPatch) {
    const now = this.profile
    const next: AssistantBot = { ...now, ...rest, personality: { ...now.personality, ...personality } }
    // 에이전트를 바꾸면 앞 에이전트의 모델과 강도는 쓸 수 없다.
    if (next.engine !== now.engine) {
      delete next.model
      delete next.effort
    }
    if (model !== undefined) {
      if (model) next.model = model
      else delete next.model
    }
    if (effort !== undefined) {
      if (effort) next.effort = effort
      else delete next.effort
    }
    this.store.setSetting(PROFILE, next)
    this.profile = next
    this.changed()
  }
  /** 다음 말부터 새 대화로 시작한다. 앞 대화는 닫지 않고 목록에 남긴다. */
  renew() {
    if (this.busy) throw new Error('비서 대화를 준비하고 있습니다. 준비가 끝난 뒤 다시 하세요.')
    if (!this.binding) return
    const past = [this.binding, ...this.before].slice(0, PAST_LIMIT)
    this.store.setSetting(PAST, past)
    this.store.assistant.delete('main')
    this.before = past
    this.binding = undefined
    this.changed()
  }
  /** 새 대화를 시작할 값. 화면은 [Pitter 사용자 요청] 뒤만 보인다. */
  first(text: string) {
    const { name, engine, model, effort } = this.profile
    const named = name === DEFAULT_ASSISTANT.name ? '' : `\n사용자가 지은 당신의 이름은 ${JSON.stringify(name)}입니다.`
    return {
      agent: engine,
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
      text: `${ASSISTANT_RULES}${named}\n\n${composeFirstMessage(this.profile, `[Pitter 사용자 요청]\n${text}`)}`,
    }
  }
  matches(hostId: string, sessionId: string) {
    return this.binding?.hostId === hostId && this.binding.sessionId === sessionId
  }
  async start(create: (name: string) => Promise<AssistantBinding>) {
    if (this.busy || this.binding)
      throw new Error('비서 메인 세션이 이미 열려 있거나 준비 중입니다. 비서 탭에서 확인하세요.')
    this.busy = true
    try {
      this.store.assistantHome.save('main', this.name, Date.now())
      const session = await create(this.name)
      this.store.assistant.save('main', session, Date.now())
      this.binding = session
      this.changed()
      return session
    } finally {
      this.busy = false
    }
  }
}
