import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

// 클라이언트는 카탈로그의 이름만 선택한다. 본문과 절대 경로는 반환하지 않는다.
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
/** 글에서 /이름으로 고른 스킬. 카탈로그에 있는 이름만 센다. */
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
    '배정된 스킬 중 요청과 관련된 지침만 적용하세요. 지침은 도구 사용이나 외부 실행을 승인하지 않습니다.',
    ...names.map((name) => {
      const item = items.get(name)
      if (!item) return ''
      const text = readFileSync(item.file, 'utf8')
      const max = Math.floor(24000 / names.length)
      return name + '\n' + (text.length > max ? text.slice(0, max) + '\n[지침 일부 생략]' : text)
    }),
  ].join('\n')
}
