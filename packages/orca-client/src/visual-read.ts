import type { AgentVisual } from '@pitter/protocol'
import * as z from 'zod'
import { AGENT_CLIENT_CAPABILITIES } from './agent-session.js'
import { OrcaRpcError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { orca, type OrcaVisualImageLabels } from './orca-runtime.js'
import { callOrcaRaw, resultOf, type OrcaConnection } from './rpc.js'

// Reading chat visuals. A visual is HTML in the folder reserved for that chat; local images inside it are read separately and filled in as data: addresses.

export type VisualLang = 'ko' | 'en'

const VISUAL = 'agentSession.readVisual'
const IMAGE = 'agentSession.readVisualImage'
const opts = { capabilities: AGENT_CLIENT_CAPABILITIES, timeoutMs: 30_000 }

const REASONS = {
  session_not_found: 'missing',
  not_found: 'missing',
  unsupported_location: 'unreadable',
  not_a_file: 'unreadable',
  outside_folder: 'unreadable',
  too_large: 'unreadable',
  not_text: 'unreadable',
} as const
const VisualShape = z.union([
  z.object({ ok: z.literal(true), html: z.string() }).passthrough(),
  z.object({ ok: z.literal(false), error: z.enum(Object.keys(REASONS) as (keyof typeof REASONS)[]) }).passthrough(),
])

const ImageShape = z.union([
  z
    .object({
      ok: z.literal(true),
      revision: z.string(),
      mimeType: z.string(),
      sizeBytes: z.number(),
      offset: z.number(),
      base64: z.string(),
    })
    .passthrough(),
  z
    .object({
      ok: z.literal(false),
      error: z.enum(['session_not_found', 'unsupported_location', 'not_found', 'not_an_image', 'too_large', 'denied']),
    })
    .passthrough(),
])

const LABELS: Record<VisualLang, OrcaVisualImageLabels> = {
  ko: {
    not_found: '이미지가 없습니다',
    not_an_image: '이미지 파일이 아닙니다',
    too_large: '이미지가 너무 큽니다',
    unavailable: '이미지를 읽지 못했습니다',
  },
  en: {
    not_found: 'Image not found',
    not_an_image: 'Not an image file',
    too_large: 'Image too large',
    unavailable: 'Image unavailable',
  },
}

const unknownMethod = (e: unknown) => e instanceof OrcaRpcError && e.code === 'method_not_found'

/** Reads one visual with its images filled in. Reasons it cannot be shown are returned as values; connection and orca errors are thrown. */
export async function readAgentVisual(
  conn: OrcaConnection,
  sessionId: string,
  file: string,
  o: { lang: VisualLang; signal?: AbortSignal },
): Promise<AgentVisual> {
  let raw: unknown
  try {
    raw = resultOf(VISUAL, await callOrcaRaw(conn, VISUAL, { sessionId, file }, opts))
  } catch (e) {
    if (unknownMethod(e)) return { ok: false, reason: 'unsupported' }
    throw e
  }
  const page = expectShape(VISUAL, raw, VisualShape)
  if (!page.ok) return { ok: false, reason: REASONS[page.error] }
  const { html } = page
  if (orca.findNativeChatVisualImageRefs(html).length === 0) return { ok: true, html, isolated: false, links: [] }

  const images = await orca.readNativeChatVisualImages({
    html,
    previous: () => undefined,
    wanted: () => !o.signal?.aborted,
    call: async (params) => {
      let response: Awaited<ReturnType<typeof callOrcaRaw>>
      try {
        response = await callOrcaRaw(conn, IMAGE, { sessionId, ...params }, opts)
      } catch {
        // No response arrived. The orca code tries once more, and if that fails, writes the reason only in place of that image.
        return 'unreachable'
      }
      try {
        return expectShape(IMAGE, resultOf(IMAGE, response), ImageShape)
      } catch (e) {
        if (unknownMethod(e)) return 'unsupported'
        // For images orca answered with an error, the reason is also written only in their place. Only responses of unknown shape are raised as errors.
        if (e instanceof OrcaRpcError) return { ok: false, error: e.code }
        throw e
      }
    },
  })
  if (images === 'abandoned') throw new DOMException('Stopped reading the visual.', 'AbortError')
  return {
    ok: true,
    html: orca.composeNativeChatVisualPage(html, images, LABELS[o.lang]),
    isolated: true,
    links: [...orca.extractNativeChatVisualStaticLinks(html)],
  }
}
