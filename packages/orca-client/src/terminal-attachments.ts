import * as z from 'zod'
import { TERMINAL_ATTACHMENT_BYTES } from '@pitter/protocol'
import { isInlineImage, fileReference } from './agent-files.js'
import { orca } from './orca-runtime.js'
import { callOrca, type OrcaConnection } from './rpc.js'

export type TerminalFile = { name: string; bytes: Buffer }
const chunkBytes = 384 * 1024
const options = { timeoutMs: 30000 }

// 한 번에 인코딩하는 원본을 384KiB로 제한한다. Orca가 받는 Base64 조각은 최대 512KiB다.
export async function uploadTerminalFile(conn: OrcaConnection, file: TerminalFile, connected: () => boolean) {
  const { name, bytes } = file
  if (bytes.length > TERMINAL_ATTACHMENT_BYTES || !connected()) throw new Error('터미널에 첨부할 수 없습니다.')
  const { uploadId } = await callOrca(
    conn,
    'clipboard.startImageUpload',
    { fileName: name, expectedBase64Length: Math.ceil(bytes.length / 3) * 4 },
    z.object({ uploadId: z.string().min(1) }),
    options,
  )
  try {
    let offset = 0
    for (let i = 0; i < bytes.length; i += chunkBytes) {
      if (!connected()) throw new Error('첨부 중 연결이 끊겼습니다.')
      const contentBase64 = bytes.subarray(i, i + chunkBytes).toString('base64')
      const reply = await callOrca(
        conn,
        'clipboard.appendImageUploadChunk',
        { uploadId, offset, contentBase64 },
        z.object({ receivedBase64Length: z.number() }),
        options,
      )
      offset += contentBase64.length
      if (reply.receivedBase64Length !== offset) throw new Error('첨부 파일 길이가 다릅니다.')
    }
    if (!connected()) throw new Error('첨부 중 연결이 끊겼습니다.')
    const path = await callOrca(conn, 'clipboard.commitImageUpload', { uploadId }, z.string().min(1).max(8192), options)
    if (!/^(?:\/|[a-z]:[\\/])/i.test(path) || /[\p{Cc}]/u.test(path) || isInlineImage(name) !== isInlineImage(path))
      throw new Error('첨부 경로를 확인할 수 없습니다.')
    return path
  } catch (e) {
    await callOrca(conn, 'clipboard.abortImageUpload', { uploadId }, z.unknown(), options).catch(() => {})
    throw e
  }
}

export async function terminalPastes(
  conn: OrcaConnection,
  agent: string,
  text: string,
  files: readonly TerminalFile[],
  connected: () => boolean,
) {
  const images: string[] = []
  const refs: string[] = []
  // 모든 업로드를 마치기 전에는 입력창에 한 글자도 쓰지 않는다.
  for (const file of files) {
    const path = await uploadTerminalFile(conn, file, connected)
    if (isInlineImage(file.name))
      images.push(orca.buildNativeChatImagePasteBytes(orca.agentImagePastePath(agent, path)))
    else refs.push(fileReference(path))
  }
  const body = [text.replaceAll('\r\n', '\n'), refs.join('\n')].filter(Boolean).join('\n\n')
  return {
    images: orca.agentImagePasteWrites(agent, images, !!body),
    paste: body ? '\x1b[200~' + body + '\x1b[201~' : '',
  }
}
