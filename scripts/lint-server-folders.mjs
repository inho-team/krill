// Folder direction rules for packages/server/src. Fails on an import in a direction that is not in the table.
// If a new direction is needed, add it to the table. If folders end up using each other (a cycle), it fails even if the
// table allows it.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Base folders used everywhere. They do not use each other. */
const BASE = ['shared', 'storage', 'orca']
/** Folders each folder uses besides the base. */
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
  mail: [],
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
/** Where everything is wired together. Other folders do not use these two. */
const TOP = ['app', 'index.ts']

const src = join(dirname(fileURLToPath(import.meta.url)), '../packages/server/src')
const files = readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.ts'))
if (!files.length) throw new Error(`No files to check: ${src}`)
const folderOf = (file) => file.split(sep)[0]

const broken = new Set()
for (const file of files) {
  const from = folderOf(file)
  if (!BASE.includes(from) && !TOP.includes(from) && !(from in ALLOWED)) {
    broken.add(`${file}: put it in a folder, and add the folder to the table if it is new`)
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
    broken.add(`the table has a cycle: ${[...path.slice(path.indexOf(folder)), folder].join(' → ')}`)
  else for (const next of ALLOWED[folder] ?? []) visit(next, [...path, folder])
}
for (const folder of Object.keys(ALLOWED)) visit(folder, [])

if (broken.size) {
  console.error('Server folder rule violations (scripts/lint-server-folders.mjs).')
  for (const line of broken) console.error(`  ${line}`)
  process.exit(1)
}
