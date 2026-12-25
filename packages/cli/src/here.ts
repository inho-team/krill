import { realpath } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { CliHere } from '@pitter/protocol'

const realpathNative = promisify(realpath.native)

/** dir가 git 연결 워크트리의 맨 위인가. submodule과 일반 저장소는 아니다. */
async function isLinkedWorktree(dir: string): Promise<boolean> {
  const git = await readFile(join(dir, '.git'), 'utf8').catch(() => '')
  return /^gitdir: .*[\\/]worktrees[\\/][^\\/]+\s*$/.test(git)
}

/** 부른 폴더. Pitter 서버가 다른 기기에 있어도 내 위치를 찾을 수 있게, 파일을 봐야 아는 것을 함께 보낸다. */
export async function here(cwd: string): Promise<CliHere> {
  const real = await realpathNative(cwd).catch(() => cwd)
  for (let dir = real; ; dir = dirname(dir)) {
    if (await isLinkedWorktree(dir)) return { cwd, real, linked: dir }
    if (dir === dirname(dir)) return { cwd, real }
  }
}
