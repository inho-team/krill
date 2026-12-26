import * as z from 'zod'
import { FileIds } from './composer.js'
import { DeviceInput } from './device.js'

const at = { x: z.number().min(0).max(1), y: z.number().min(0).max(1) }
const side = z.number().int().min(200).max(2000)
const step = z.number().min(-5000).max(5000)
const [, , key] = DeviceInput.options

/**
 * Screen → server (/api/v1/browser-ws). Positions are sent as a ratio of the screen (0..1).
 * Except for arrived, these are only heard in a space the user is controlling from a remote screen.
 */
export const BrowserScreenInput = z.discriminatedUnion('type', [
  /** Size of the pane that will show the page. */
  z.object({ type: z.literal('size'), width: side, height: side }).strict(),
  /** cancel: undoes an ongoing press (when a system gesture on the phone took over). */
  z.object({ type: z.literal('touch'), phase: z.enum(['begin', 'move', 'end', 'cancel']), ...at }).strict(),
  z.object({ type: z.literal('wheel'), ...at, dx: step, dy: step }).strict(),
  z.object({ type: z.literal('text'), text: z.string().max(5000) }).strict(),
  key,
  /** The cursor reached the position that was sent (cursor). View-only screens send this too. */
  z.object({ type: z.literal('arrived'), n: z.number().int().min(1) }).strict(),
  /** Answers what the page asked (BrowserPrompt). false is cancel. */
  z
    .object({
      type: z.literal('answer'),
      id: z.string().max(100),
      value: z.union([z.boolean(), z.string().max(100), z.array(z.number().int().min(0)).max(500), FileIds]),
    })
    .strict(),
])
export type BrowserScreenInput = z.infer<typeof BrowserScreenInput>

/** An input that opens an operating system dialog when clicked. The remote screen lets the user choose instead. */
export type BrowserPick =
  | { kind: 'select'; multiple: boolean; options: { label: string; disabled?: true; selected?: true }[] }
  /** input is an HTML type, like `date`. */
  | { kind: 'input'; input: string; value: string; min?: string; max?: string }

/** Something the page asks the user. Stays on screen until answered. */
export type BrowserPrompt = { id: string } & (
  | { kind: 'dialog'; dialog: string; message: string }
  | BrowserPick
  /** Asks for files. The answer is the ids of the held files (HeldFile). Only asked on screens that said they can accept it (files=1). */
  | { kind: 'file'; multiple: boolean }
)

/** Server → screen. Images go separately as device frames (kind 1, size 0×0). */
export type BrowserScreenMessage =
  | { type: 'prompt'; prompt: BrowserPrompt | null }
  /** The position the agent will act on soon (0..1). Answer with arrived when the cursor gets there; with press, it clicks right after. */
  | { type: 'cursor'; n: number; x: number; y: number; press?: true }
  /** file: the page asked for a file, but it cannot be uploaded on this screen. */
  | { type: 'notice'; code: 'file' }
