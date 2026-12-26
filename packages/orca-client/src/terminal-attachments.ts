import * as z from 'zod'
import { TERMINAL_ATTACHMENT_BYTES } from '@pitter/protocol'
import { isInlineImage, fileReference } from './agent-files.js'
import { orca } from './orca-runtime.js'
import { callOrca, type OrcaConnection } from './rpc.js'

export type TerminalFile = { name: string; bytes: Buffer }
const chunkBytes = 384 * 1024
const options = { timeoutMs: 30000 }

// Limits the source encoded at once to 384KiB. Orca accepts Base64 chunks of at most 512KiB.
export async function uploadTerminalFile(conn: OrcaConnection, file: TerminalFile, connected: () => boolean) {
  const { name, bytes } = file
  if (bytes.length > TERMINAL_ATTACHMENT_BYTES || !connected()) throw new Error('Cannot attach to the terminal.')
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
      if (!connected()) throw new Error('The connection was lost while attaching.')
      const contentBase64 = bytes.subarray(i, i + chunkBytes).toString('base64')
      const reply = await callOrca(
        conn,
        'clipboard.appendImageUploadChunk',
        { uploadId, offset, contentBase64 },
        z.object({ receivedBase64Length: z.number() }),
        options,
      )
      offset += contentBase64.length
      if (reply.receivedBase64Length !== offset) throw new Error('The attachment length is different.')
    }
    if (!connected()) throw new Error('The connection was lost while attaching.')
    const path = await callOrca(conn, 'clipboard.commitImageUpload', { uploadId }, z.string().min(1).max(8192), options)
    if (!/^(?:\/|[a-z]:[\\/])/i.test(path) || /[\p{Cc}]/u.test(path) || isInlineImage(name) !== isInlineImage(path))
      throw new Error('Cannot confirm the attachment path.')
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
  // Not a single character is written to the input box until every upload is done.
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
