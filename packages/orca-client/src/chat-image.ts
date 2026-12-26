import type { AgentImage, AgentItem } from '@pitter/protocol'
import * as z from 'zod'
import { OrcaRpcError } from './errors.js'
import { callOrca, type OrcaConnection } from './rpc.js'

// Reads images attached to a message again.
// Paths on that device are not sent to the screen. A field on the item would go out as is, so the path is kept outside the item.
const paths = new WeakMap<AgentItem, readonly string[]>()

export function withImages(item: AgentItem, images: readonly string[]): AgentItem {
  if (!images.length) return item
  const out = { ...item, images: images.length }
  paths.set(out, images)
  return out
}

/** Path on that device of the index-th image attached to an item. */
export const imagePath = (item: AgentItem | undefined, index: number): string | undefined =>
  item && paths.get(item)?.[index]

const ImageShape = z
  .object({ content: z.string(), isImage: z.boolean().optional(), mimeType: z.string().optional() })
  .passthrough()

/** Reads the image. ok: false if orca refuses (deleted, too large, not an image); connection errors are thrown. */
export async function readChatImage(
  conn: OrcaConnection,
  worktreeId: string,
  path: string,
  signal?: AbortSignal,
): Promise<AgentImage> {
  try {
    const r = await callOrca(conn, 'files.readChatImage', { worktree: `id:${worktreeId}`, path }, ImageShape, {
      timeoutMs: 30_000,
      signal,
    })
    if (!r.isImage || !r.mimeType || !/^image\/(png|jpeg|gif|webp)$/.test(r.mimeType)) return { ok: false }
    return { ok: true, mimeType: r.mimeType, data: r.content }
  } catch (e) {
    if (e instanceof OrcaRpcError) return { ok: false }
    throw e
  }
}
