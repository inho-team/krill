import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { here } from '../src/here.js'

test('finds the real path of the calling folder and its linked worktree', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'krill 여기-')))
  const dir = (p: string, git?: string) => {
    mkdirSync(join(root, p, 'src'), { recursive: true })
    if (git) writeFileSync(join(root, p, '.git'), `gitdir: ${git}\n`)
    return join(root, p)
  }
  const main = dir('repo')
  mkdirSync(join(main, '.git'))
  expect(await here(join(main, 'src'))).toEqual({ cwd: join(main, 'src'), real: join(main, 'src') })

  const scratch = dir('repo/.claude/worktrees/t', join(main, '.git/worktrees/t'))
  expect(await here(join(scratch, 'src'))).toMatchObject({ linked: scratch })
  expect(await here(scratch)).toMatchObject({ linked: scratch })
  // The form git uses on Windows.
  const win = dir('win', 'C:/repo/.git/worktrees/w')
  expect(await here(win)).toMatchObject({ linked: win })

  expect((await here(join(dir('repo/vendor', '../.git/modules/vendor'), 'src'))).linked).toBeUndefined()

  symlinkSync(scratch, join(root, 'link'))
  expect(await here(join(root, 'link/src'))).toEqual({
    cwd: join(root, 'link/src'),
    real: join(scratch, 'src'),
    linked: scratch,
  })
})

test('uses the received path as is when the folder does not exist', async () => {
  expect(await here('/nonexistent/x')).toEqual({ cwd: '/nonexistent/x', real: '/nonexistent/x' })
})
