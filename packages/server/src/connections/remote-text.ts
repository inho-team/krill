import { createHash, randomUUID } from 'node:crypto'
import { joinPath, parentOf, type RemoteFiles, type RemoteStat } from '@pitter/connections/files'
import { REMOTE_TEXT_BYTES, type RemoteText, type RemoteTextSave, type RemoteTextSaved } from '@pitter/protocol'
import { fileError, refuse } from './file-errors.js'

const hashOf = (data: Buffer) => createHash('sha256').update(data).digest('hex')

/** Name of an unfinished temporary file. Including the original name could exceed the length limit. */
export const partName = (id: string): string => `.pitter-${id}.part`

async function load(files: RemoteFiles, path: string): Promise<{ file: RemoteText; stat: RemoteStat }> {
  const real = await files.realpath(path)
  const stat = await files.stat(real)
  if (!stat) throw refuse('not_found', 'That file does not exist on the server')
  if (stat.kind !== 'file') throw refuse('not_text', 'It is not a text file')
  if (stat.size > REMOTE_TEXT_BYTES) throw refuse('too_large', 'The file is too large to open in the editor')
  const pieces: Buffer[] = []
  await files.read(real, { from: 0, size: stat.size }, (b) => void pieces.push(b))
  const data = Buffer.concat(pieces)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  } catch {
    throw refuse('not_text', 'It is not UTF-8 text')
  }
  if (text.includes('\0')) throw refuse('not_text', 'It is not a text file')
  return { file: { path: real, text, hash: hashOf(data), modifiedAt: stat.modifiedAt }, stat }
}

export async function readText(files: RemoteFiles, path: string): Promise<RemoteText> {
  return (await load(files, path)).file
}

/**
 * Saves only if it has not changed since it was opened. Writes to a temporary file in the same folder, then swaps it in at once.
 * If cut off while writing, the original stays intact. Files that cannot be handled this way are written in place after asking the user.
 */
export async function saveText(files: RemoteFiles, q: RemoteTextSave): Promise<RemoteTextSaved> {
  const { file: current, stat } = await load(files, q.path)
  if (current.hash !== q.base) return { state: 'changed', current }
  const data = Buffer.from(q.text)
  if (data.length > REMOTE_TEXT_BYTES) throw refuse('too_large', 'The text is too large to save')

  if (q.inPlace) await files.write(current.path, [data])
  else {
    const temp = files.atomic ? await stage(files, current.path, stat, data) : undefined
    if (temp === undefined) return { state: 'confirm_in_place' }
    try {
      // It may have been changed elsewhere during the upload.
      const now = await files.stat(current.path)
      if (now?.modifiedAt !== stat.modifiedAt || now.size !== stat.size) {
        await files.unlink(temp)
        return { state: 'changed', current: await readText(files, current.path) }
      }
      await files.replace(temp, current.path)
    } catch (e) {
      await files.unlink(temp).catch(() => {})
      throw e
    }
  }
  const after = await files.stat(current.path)
  return {
    state: 'saved',
    file: { path: current.path, text: q.text, hash: hashOf(data), modifiedAt: after?.modifiedAt ?? 0 },
  }
}

/** Creates a temporary file with the same permissions and owner. undefined if the folder is not writable or the owner cannot be matched. */
async function stage(files: RemoteFiles, path: string, stat: RemoteStat, data: Buffer): Promise<string | undefined> {
  const temp = joinPath(parentOf(path), partName(randomUUID()))
  try {
    // Create it readable only by the owner, so other users cannot read it before the permissions are set.
    await files.write(temp, [data], { mode: 0o600 })
    const made = await files.lstat(temp)
    if (made && (made.uid !== stat.uid || made.gid !== stat.gid)) await files.chown(temp, stat.uid, stat.gid)
    await files.chmod(temp, stat.mode)
    return temp
  } catch (e) {
    await files.unlink(temp).catch(() => {})
    const failed = fileError(e)
    if (failed.code === 'denied' || failed.code === 'failed') return undefined
    throw failed
  }
}
