import { globSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { KOREAN_TEXT } from '@pitter/protocol'

// Messages the code puts together from parts, with a part that proves they are still said.
const JOINED: Record<string, string> = {
  '{0}: the user refused it ({1}). Fix it and upload it again.': 'the user refused it${',
  '{0}: the user refused it. Fix it and upload it again.': '. Fix it and upload it again.',
  'Team not found: {0}': "TeamNotFound('Team'",
  'Ticket not found: {0}': "TeamNotFound('Ticket'",
  'Workflow not found: {0}': "TeamNotFound('Workflow'",
  'Run not found: {0}': "TeamNotFound('Run'",
}

// Changing an English message without its line in packages/protocol/src/i18n would leave Korean screens in English.
it('has no Korean for a message that the code no longer says', () => {
  const root = fileURLToPath(new URL('../../..', import.meta.url))
  const code = globSync(['packages/*/src/**/*.ts', 'apps/desktop/src/**/*.ts'], { cwd: root })
    .filter((f) => !f.replaceAll('\\', '/').startsWith('packages/protocol/src/i18n/'))
    .map((f) => readFileSync(`${root}/${f}`, 'utf8'))
    .join('\n')
    .replace(/\\(['"`\\])/g, '$1')
  const missing = KOREAN_TEXT.filter(([en]) =>
    (JOINED[en] ? [JOINED[en]] : en.split(/\{\d+\*?\}/)).some((part) => !code.includes(part.trim())),
  )
  expect(missing.map(([en]) => en)).toEqual([])
})
