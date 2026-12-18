// out/observed/*.json을 한 번 더 가려 커밋용 observed/로 옮긴다. 실행: node scripts/copy-observed.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { redact } from '../probes/observe.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
mkdirSync(`${root}observed`, { recursive: true })
for (const f of readdirSync(`${root}out/observed`).filter((n) => n.endsWith('.json') && !n.includes('debug'))) {
  const value = JSON.parse(readFileSync(`${root}out/observed/${f}`, 'utf8'))
  writeFileSync(`${root}observed/${f}`, `${JSON.stringify(redact(value), null, 2)}\n`)
}
console.log('observed/ 갱신')
