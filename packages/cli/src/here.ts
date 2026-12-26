import { realpath } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { CliHere } from '@pitter/protocol'

const realpathNative = promisify(realpath.native)

/** Whether dir is the top of a git linked worktree. Submodules and plain repositories are not. */
async function isLinkedWorktree(dir: string): Promise<boolean> {
  const git = await readFile(join(dir, '.git'), 'utf8').catch(() => '')
  return /^gitdir: .*[\\/]worktrees[\\/][^\\/]+\s*$/.test(git)
}

/** The calling folder. Also sends what can only be known by looking at files, so that the location can be found even when the Pitter server is on another device. */
export async function here(cwd: string): Promise<CliHere> {
  const real = await realpathNative(cwd).catch(() => cwd)
  for (let dir = real; ; dir = dirname(dir)) {
    if (await isLinkedWorktree(dir)) return { cwd, real, linked: dir }
    if (dir === dirname(dir)) return { cwd, real }
  }
}
