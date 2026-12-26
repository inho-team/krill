import { createHash, randomUUID } from 'node:crypto'
import { joinPath, parentOf, type RemoteFiles, type RemoteStat } from '@pitter/connections/files'
import { REMOTE_TEXT_BYTES, type RemoteText, type RemoteTextSave, type RemoteTextSaved } from '@pitter/protocol'
import { fileError, refuse } from './file-errors.js'

const hashOf = (data: Buffer) => createHash('sha256').update(data).digest('hex')

/** 덜 쓴 임시 파일의 이름. 원래 이름을 넣으면 길이 한도를 넘을 수 있다. */
export const partName = (id: string): string => `.pitter-${id}.part`

async function load(files: RemoteFiles, path: string): Promise<{ file: RemoteText; stat: RemoteStat }> {
  const real = await files.realpath(path)
  const stat = await files.stat(real)
  if (!stat) throw refuse('not_found', '서버에 그 파일이 없다')
  if (stat.kind !== 'file') throw refuse('not_text', '글 파일이 아니다')
  if (stat.size > REMOTE_TEXT_BYTES) throw refuse('too_large', '편집기로 열기에는 파일이 크다')
  const pieces: Buffer[] = []
  await files.read(real, { from: 0, size: stat.size }, (b) => void pieces.push(b))
  const data = Buffer.concat(pieces)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  } catch {
    throw refuse('not_text', 'UTF-8 글이 아니다')
  }
  if (text.includes('\0')) throw refuse('not_text', '글 파일이 아니다')
  return { file: { path: real, text, hash: hashOf(data), modifiedAt: stat.modifiedAt }, stat }
}

export async function readText(files: RemoteFiles, path: string): Promise<RemoteText> {
  return (await load(files, path)).file
}

/**
 * 연 뒤로 바뀌지 않았을 때만 저장한다. 같은 폴더의 임시 파일에 쓴 다음 한 번에 바꿔치기한다.
 * 쓰다가 끊겨도 원래 파일은 그대로다. 그렇게 못 하는 파일은 사용자에게 물은 뒤 제자리에 쓴다.
 */
export async function saveText(files: RemoteFiles, q: RemoteTextSave): Promise<RemoteTextSaved> {
  const { file: current, stat } = await load(files, q.path)
  if (current.hash !== q.base) return { state: 'changed', current }
  const data = Buffer.from(q.text)
  if (data.length > REMOTE_TEXT_BYTES) throw refuse('too_large', '저장하기에는 글이 크다')

  if (q.inPlace) await files.write(current.path, [data])
  else {
    const temp = files.atomic ? await stage(files, current.path, stat, data) : undefined
    if (temp === undefined) return { state: 'confirm_in_place' }
    try {
      // 올리는 동안 다른 곳에서 고쳤을 수 있다.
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

/** 권한과 주인이 같은 임시 파일을 만든다. 폴더에 쓸 수 없거나 주인을 맞추지 못하면 undefined. */
async function stage(files: RemoteFiles, path: string, stat: RemoteStat, data: Buffer): Promise<string | undefined> {
  const temp = joinPath(parentOf(path), partName(randomUUID()))
  try {
    // 권한을 맞추기 전에 다른 사용자가 읽지 못하게 주인만 읽는 파일로 만든다.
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
