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
/** How many past conversations are remembered so they can be reopened. */
const PAST_LIMIT = 20

/** The single assistant shared by the local window and registered devices. Independent of the lifetime of teams and work tabs. */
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
    // Fields added after saving are filled with defaults. For model and effort, empty is also a chosen value, so keep them as saved.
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
  /** Changes the settings. The open conversation is left alone; they apply from the next conversation started. */
  patch({ personality, model, effort, ...rest }: AssistantPatch) {
    const now = this.profile
    const next: AssistantBot = { ...now, ...rest, personality: { ...now.personality, ...personality } }
    // When the agent changes, the previous agent's model and effort cannot be used.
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
  /** Starts a new conversation from the next message. The previous one is not closed and stays in the list. */
  renew() {
    if (this.busy) throw new Error('The assistant conversation is being prepared. Try again once it is ready.')
    if (!this.binding) return
    const past = [this.binding, ...this.before].slice(0, PAST_LIMIT)
    this.store.setSetting(PAST, past)
    this.store.assistant.delete('main')
    this.before = past
    this.binding = undefined
    this.changed()
  }
  /** Values to start a new conversation with. The screen shows only what follows [Pitter 사용자 요청]. */
  first(text: string) {
    const { name, engine, model, effort } = this.profile
    const named = name === DEFAULT_ASSISTANT.name ? '' : `\nThe name the user gave you is ${JSON.stringify(name)}.`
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
      throw new Error('The assistant main session is already open or being prepared. Check the assistant tab.')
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
