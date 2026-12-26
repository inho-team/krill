// 이전 키로 잠근 것을 모두 새 키로 바꿔 잠그고 이전 키를 지운다. 앱을 켤 때마다 부르며, 이전 키가 없으면 할 일이 없다.
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Cipher } from './login-store.js'
import { isNew, OldKeyError, openOldest, type OldKeys } from './old-key.js'

/** 새 키로 바꿔 잠근 것을 준다. 이미 새 키로 잠갔으면 없다. */
export type Reseal = (data: Buffer) => Promise<Buffer | undefined>

/** 프로필과 기기마다 파일이 따로 있다. 이번에 열지 않은 것까지 이름으로 찾는다. */
const SEALED = /^(browser-(login|passwords)(-.+)?|google-calendar\.enc)$/
const NOT_SEALED = /\.(json|next|moving)$|\.broken-\d+$/

export async function moveKeys(o: {
  dir: string
  cipher: Cipher
  old: OldKeys
  /** 연결의 비밀값을 하나씩 바꿔 잠근다. */
  secrets(reseal: Reseal): Promise<void>
}): Promise<'none' | 'moved' | 'later'> {
  const names = await o.old.left()
  if (!names.length) return 'none'
  let blocked = false
  const reseal =
    (jsonOnly: boolean): Reseal =>
    async (data) => {
      if (isNew(data)) return undefined
      let opened: { text: string; json: boolean }
      try {
        opened = await openOldest(o.old, data)
      } catch (e) {
        // 키를 열었는데도 안 풀리면 이미 깨진 것이다. 그대로 두고 넘어간다.
        if (!(e instanceof OldKeyError && e.sure)) blocked = true
        return undefined
      }
      if (jsonOnly && !opened.json) return undefined
      const sealed = await o.cipher.seal(opened.text)
      if ((await o.cipher.open(sealed)) !== opened.text) throw new Error('새 키로 잠근 것이 다르게 열린다')
      return sealed
    }

  for (const e of readdirSync(o.dir, { withFileTypes: true })) {
    if (!e.isFile() || !SEALED.test(e.name) || NOT_SEALED.test(e.name)) continue
    const file = join(o.dir, e.name)
    const before = read(file)
    if (!before) continue
    const sealed = await reseal(true)(before)
    if (sealed) replace(file, before, sealed)
  }
  await o.secrets(reseal(false))
  if (blocked) return 'later'
  // 옮기는 동안 이전 키로 잠근 것이 새로 생기지는 않는다. 저장은 늘 새 키로 한다.
  for (const name of names) await o.old.remove(name)
  return 'moved'
}

/** 읽은 뒤에 앱이 새로 저장했거나 지웠으면 그것을 둔다. 확인과 바꾸기 사이에 다른 일이 끼지 않도록 기다리지 않는다. */
function replace(file: string, before: Buffer, sealed: Buffer): void {
  const next = `${file}.moving`
  writeFileSync(next, sealed, { mode: 0o600 })
  if (read(file)?.equals(before)) renameSync(next, file)
  else rmSync(next, { force: true })
}

/** 그사이 지웠으면 없다. */
function read(file: string): Buffer | undefined {
  try {
    return readFileSync(file)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}
