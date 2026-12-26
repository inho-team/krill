// packages/server/src의 폴더 방향 규칙. 표에 없는 방향으로 import하면 멈춘다.
// 새로 필요한 방향이면 표에 더한다. 폴더끼리 서로 쓰게 되면(순환) 표에 있어도 멈춘다.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 어디서나 쓰는 바탕 폴더. 서로는 쓰지 않는다. */
const BASE = ['shared', 'storage', 'orca']
/** 폴더가 바탕 말고 더 쓰는 폴더. */
const ALLOWED = {
  hosts: [],
  terminals: ['hosts'],
  callers: ['hosts'],
  agents: ['hosts', 'terminals'],
  git: ['hosts', 'terminals', 'agents'],
  browser: [],
  computer: ['hosts', 'callers'],
  devices: [],
  connections: [],
  video: [],
  knowledge: [],
  scenes: ['browser'],
  design: ['browser'],
  capture: ['browser'],
  teams: [],
  workflows: ['teams'],
  tasks: ['hosts', 'callers', 'agents'],
  channels: ['hosts', 'callers', 'tasks', 'workflows'],
  schedule: ['hosts'],
  remote: [],
  cli: [
    'hosts',
    'callers',
    'browser',
    'computer',
    'video',
    'scenes',
    'design',
    'capture',
    'teams',
    'tasks',
    'channels',
    'remote',
  ],
}
/** 모두를 이어 붙이는 곳. 다른 폴더는 이 둘을 쓰지 않는다. */
const TOP = ['app', 'index.ts']

const src = join(dirname(fileURLToPath(import.meta.url)), '../packages/server/src')
const files = readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.ts'))
if (!files.length) throw new Error(`검사할 파일이 없다: ${src}`)
const folderOf = (file) => file.split(sep)[0]

const broken = new Set()
for (const file of files) {
  const from = folderOf(file)
  if (!BASE.includes(from) && !TOP.includes(from) && !(from in ALLOWED)) {
    broken.add(`${file}: 폴더 안에 두고, 새 폴더면 표에 더한다`)
    continue
  }
  const text = readFileSync(join(src, file), 'utf8')
  for (const [, spec] of text.matchAll(/\b(?:from|import)\s*\(?\s*['"](\.\.?\/[^'"\n]+)['"]/g)) {
    const to = folderOf(relative(src, resolve(src, dirname(file), spec)).replace(/\.js$/, '.ts'))
    if (to === from) continue
    if (from === 'index.ts' || (from === 'app' && to !== 'index.ts')) continue
    if (from in ALLOWED && (BASE.includes(to) || ALLOWED[from].includes(to))) continue
    broken.add(`${file}: ${from} → ${to}(${spec})`)
  }
}

const visit = (folder, path) => {
  if (path.includes(folder))
    broken.add(`표에 순환이 있다: ${[...path.slice(path.indexOf(folder)), folder].join(' → ')}`)
  else for (const next of ALLOWED[folder] ?? []) visit(next, [...path, folder])
}
for (const folder of Object.keys(ALLOWED)) visit(folder, [])

if (broken.size) {
  console.error('서버 폴더 규칙에 어긋난다(scripts/lint-server-folders.mjs).')
  for (const line of broken) console.error(`  ${line}`)
  process.exit(1)
}
