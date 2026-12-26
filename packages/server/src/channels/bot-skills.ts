import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

// The client chooses only names from the catalog. The body and absolute path are never returned.
function catalog() {
  const items = new Map<string, { name: string; description: string; file: string }>()
  function scan(root: string, nested: boolean) {
    let names: string[]
    try {
      names = readdirSync(root)
    } catch {
      return
    }
    for (const name of names) {
      if (items.has(name) || !/^[\w][\w.-]*$/.test(name)) continue
      const file = join(root, name, 'SKILL.md')
      try {
        const stat = statSync(file)
        if (!stat.isFile() || stat.size > 512000) continue
        const text = readFileSync(file, 'utf8')
        const description = (text.match(/^description:\s*(.+)$/m)?.[1] ?? '').slice(0, 180)
        items.set(name, { name, description, file })
      } catch {
        if (nested) scan(join(root, name), false)
        continue
      }
    }
  }
  for (const base of ['.codex', '.agents', '.claude', '.hermes'])
    scan(join(homedir(), base, 'skills'), base === '.hermes')
  return items
}
export function skills() {
  return [...catalog().values()]
    .map(({ name, description }) => ({ name, description }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
/** Skills picked with /name in the text. Only names in the catalog count. */
export function calledSkills(text: string, known: () => Pick<Map<string, unknown>, 'has'> = catalog): string[] {
  const names = [...text.matchAll(/(?:^|\s)\/([\w][\w.-]*)(?=\s|$)/g)].map((m) => m[1]!)
  if (!names.length) return []
  const items = known()
  return [...new Set(names)].filter((n) => items.has(n)).slice(0, 4)
}
export function guidance(names: string[]) {
  if (!names.length) return ''
  const items = catalog()
  return [
    'Of the assigned skills, apply only the guidance relevant to the request. The guidance does not approve tool use or external actions.',
    ...names.map((name) => {
      const item = items.get(name)
      if (!item) return ''
      const text = readFileSync(item.file, 'utf8')
      const max = Math.floor(24000 / names.length)
      return name + '\n' + (text.length > max ? text.slice(0, max) + '\n[part of the guidance omitted]' : text)
    }),
  ].join('\n')
}
