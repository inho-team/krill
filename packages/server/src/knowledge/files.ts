// Handles files inside the knowledge folder. Links inside the folder are not followed.
import { constants, type Dirent } from 'node:fs'
import { lstat, open, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'

/** Whether it is a real folder, not a link. */
export async function isFolder(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory()
  } catch (e) {
    if (missing(e)) return false
    throw e
  }
}

/** Entries in a folder. An empty list if the folder does not exist. */
export async function entries(path: string): Promise<Dirent[]> {
  try {
    return await readdir(path, { withFileTypes: true })
  } catch (e) {
    if (missing(e)) return []
    throw e
  }
}

/** Reads only regular files. Stops at a link. */
export async function readPlain(path: string): Promise<Buffer> {
  // Windows has no O_NOFOLLOW, so check the kind first.
  if (!(await lstat(path)).isFile()) throw new Error('It is not a regular file.')
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    return await file.readFile()
  } finally {
    await file.close()
  }
}

/** Renames only after everything is written to disk. Quitting partway leaves no half-written file. */
export async function writeWhole(path: string, data: string | Uint8Array): Promise<void> {
  const next = join(dirname(path), '.next')
  // A leftover file could be a link, so delete it and create a new one.
  await rm(next, { force: true })
  await writeFile(next, data, { flag: 'wx', mode: 0o600, flush: true })
  await rename(next, path)
}
