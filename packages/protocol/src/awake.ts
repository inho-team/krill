import * as z from 'zod'

/**
 * 서버가 도는 컴퓨터의 잠자기 막기.
 * on: 늘 막는다. agents: 그 컴퓨터의 에이전트가 일하는 동안만 막는다. off: 막지 않는다.
 * screen: 막는 동안 화면도 켜 둔다.
 */
export const AwakeSetting = z.object({ mode: z.enum(['on', 'agents', 'off']), screen: z.boolean() }).strict()
export type AwakeSetting = z.infer<typeof AwakeSetting>

/** active: 지금 잠자기를 막고 있는지. */
export type AwakeState = AwakeSetting & { active: boolean }

/** 데스크톱 앱 없이 띄운 서버는 잠자기를 막지 못한다. */
export type AwakeAnswer = { supported: false } | ({ supported: true } & AwakeState)
