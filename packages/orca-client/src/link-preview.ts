import { PagePreview, PreviewRequest } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const result = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('page'), preview: PagePreview }),
  z.object({ kind: z.literal('unavailable') }),
])

export async function readLinkPreview(
  conn: OrcaConnection,
  url: string,
  signal?: AbortSignal,
): Promise<PagePreview | null> {
  const request = PreviewRequest.safeParse({ url })
  if (!request.success) return null
  const response = await callOrca(conn, 'linkPreview.get', request.data, result, { signal, timeoutMs: 15000 })
  return response.kind === 'page' ? response.preview : null
}
