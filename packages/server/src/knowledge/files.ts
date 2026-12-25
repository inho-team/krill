// 지식 폴더 안의 파일을 다루는 부분. 폴더 안의 링크는 따라가지 않는다.
import { constants, type Dirent } from 'node:fs'
import { lstat, open, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'

/** 링크가 아닌 진짜 폴더인가. */
export async function isFolder(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory()
  } catch (e) {
    if (missing(e)) return false
    throw e
  }
}

/** 폴더 안의 항목. 폴더가 없으면 빈 목록이다. */
export async function entries(path: string): Promise<Dirent[]> {
  try {
    return await readdir(path, { withFileTypes: true })
  } catch (e) {
    if (missing(e)) return []
    throw e
  }
}

/** 보통 파일만 읽는다. 링크면 멈춘다. */
export async function readPlain(path: string): Promise<Buffer> {
  // Windows에는 O_NOFOLLOW가 없어 먼저 종류를 본다.
  if (!(await lstat(path)).isFile()) throw new Error('보통 파일이 아니다.')
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    return await file.readFile()
  } finally {
    await file.close()
  }
}

/** 디스크에 다 쓴 뒤에 이름을 바꿔 놓는다. 도중에 꺼져도 반만 쓴 파일이 남지 않는다. */
export async function writeWhole(path: string, data: string | Uint8Array): Promise<void> {
  const next = join(dirname(path), '.next')
  // 앞서 남은 파일이 링크일 수 있어 지우고 새로 만든다.
  await rm(next, { force: true })
  await writeFile(next, data, { flag: 'wx', mode: 0o600, flush: true })
  await rename(next, path)
}
