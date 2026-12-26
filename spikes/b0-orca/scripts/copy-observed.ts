// Masks out/observed/*.json once more and moves them to observed/ for committing. Run: node scripts/copy-observed.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { redact } from '../probes/observe.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
mkdirSync(`${root}observed`, { recursive: true })
for (const f of readdirSync(`${root}out/observed`).filter((n) => n.endsWith('.json') && !n.includes('debug'))) {
  const value = JSON.parse(readFileSync(`${root}out/observed/${f}`, 'utf8'))
  writeFileSync(`${root}observed/${f}`, `${JSON.stringify(redact(value), null, 2)}\n`)
}
console.log('observed/ updated')
