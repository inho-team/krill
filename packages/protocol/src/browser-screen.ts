import * as z from 'zod'
import { FileIds } from './composer.js'
import { DeviceInput } from './device.js'

const at = { x: z.number().min(0).max(1), y: z.number().min(0).max(1) }
const side = z.number().int().min(200).max(2000)
const step = z.number().min(-5000).max(5000)
const [, , key] = DeviceInput.options

/**
 * 화면 → 서버(/api/v1/browser-ws). 자리는 화면의 비율(0..1)로 보낸다.
 * arrived 말고는 사용자가 원격 화면에서 조작하는 공간에서만 듣는다.
 */
export const BrowserScreenInput = z.discriminatedUnion('type', [
  /** 페이지를 보여 줄 칸의 크기. */
  z.object({ type: z.literal('size'), width: side, height: side }).strict(),
  /** cancel: 누르던 것을 없던 일로 한다(폰의 시스템 동작이 가로챘을 때). */
  z.object({ type: z.literal('touch'), phase: z.enum(['begin', 'move', 'end', 'cancel']), ...at }).strict(),
  z.object({ type: z.literal('wheel'), ...at, dx: step, dy: step }).strict(),
  z.object({ type: z.literal('text'), text: z.string().max(5000) }).strict(),
  key,
  /** 보내 온 자리(cursor)에 커서가 닿았다. 보기만 하는 화면도 보낸다. */
  z.object({ type: z.literal('arrived'), n: z.number().int().min(1) }).strict(),
  /** 페이지가 물은 것(BrowserPrompt)에 답한다. false는 취소. */
  z
    .object({
      type: z.literal('answer'),
      id: z.string().max(100),
      value: z.union([z.boolean(), z.string().max(100), z.array(z.number().int().min(0)).max(500), FileIds]),
    })
    .strict(),
])
export type BrowserScreenInput = z.infer<typeof BrowserScreenInput>

/** 누르면 운영체제 창이 뜨는 입력. 원격 화면에서 대신 고르게 한다. */
export type BrowserPick =
  | { kind: 'select'; multiple: boolean; options: { label: string; disabled?: true; selected?: true }[] }
  /** input은 `date`처럼 HTML의 type이다. */
  | { kind: 'input'; input: string; value: string; min?: string; max?: string }

/** 페이지가 사용자에게 묻는 것. 답할 때까지 화면에 보인다. */
export type BrowserPrompt = { id: string } & (
  | { kind: 'dialog'; dialog: string; message: string }
  | BrowserPick
  /** 파일을 달라고 한다. 답은 맡긴 파일(HeldFile)의 id들이다. 받을 수 있다고 한 화면(files=1)에만 묻는다. */
  | { kind: 'file'; multiple: boolean }
)

/** 서버 → 화면. 그림은 따로 기기 프레임(kind 1, 크기 0×0)으로 간다. */
export type BrowserScreenMessage =
  | { type: 'prompt'; prompt: BrowserPrompt | null }
  /** 에이전트가 곧 조작할 자리(0..1). 커서가 닿으면 arrived로 답하고, press면 이어서 누른다. */
  | { type: 'cursor'; n: number; x: number; y: number; press?: true }
  /** file: 페이지가 파일을 달라고 했지만 이 화면에서는 올릴 수 없다. */
  | { type: 'notice'; code: 'file' }
