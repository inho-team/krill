import type { AgentImage, AgentItem } from '@pitter/protocol'
import * as z from 'zod'
import { OrcaRpcError } from './errors.js'
import { callOrca, type OrcaConnection } from './rpc.js'

// 메시지에 붙인 그림을 다시 읽는다.
// 그 기기 안의 경로는 화면에 보내지 않는다. 항목에 칸을 두면 그대로 나가므로 항목 밖에 적어 둔다.
const paths = new WeakMap<AgentItem, readonly string[]>()

export function withImages(item: AgentItem, images: readonly string[]): AgentItem {
  if (!images.length) return item
  const out = { ...item, images: images.length }
  paths.set(out, images)
  return out
}

/** 항목에 붙은 index번째 그림의 그 기기 안 경로. */
export const imagePath = (item: AgentItem | undefined, index: number): string | undefined =>
  item && paths.get(item)?.[index]

const ImageShape = z
  .object({ content: z.string(), isImage: z.boolean().optional(), mimeType: z.string().optional() })
  .passthrough()

/** 그림을 읽는다. orca가 거절하면(지움, 너무 큼, 그림이 아님) ok: false이고, 연결 오류는 던진다. */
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
