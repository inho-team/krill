import * as z from 'zod'

/**
 * Keeps the computer that runs the server from sleeping.
 * on: always. agents: only while agents on that computer are working. off: never.
 * screen: also keeps the screen on in the meantime.
 */
export const AwakeSetting = z.object({ mode: z.enum(['on', 'agents', 'off']), screen: z.boolean() }).strict()
export type AwakeSetting = z.infer<typeof AwakeSetting>

/** active: whether sleep is being prevented right now. */
export type AwakeState = AwakeSetting & { active: boolean }

/** A server started without the desktop app cannot prevent sleep. */
export type AwakeAnswer = { supported: false } | ({ supported: true } & AwakeState)
