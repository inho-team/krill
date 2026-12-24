import { readdirSync, readFileSync } from 'node:fs'

// 묶은 뒤에도 pitter.mjs 옆의 skills 폴더를 읽는다.
const dir = new URL('./skills/', import.meta.url)

export const skillNames = (): string[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.slice(0, -3))
    .sort()

/** 스킬 본문. 목록에 있는 이름만 받는다(경로를 넘길 수 없다). */
export const skillGuide = (asked: string): string | undefined => {
  // 이미 설치된 안내문은 옛 이름(krill-*)으로 부른다.
  const name = asked.replace(/^krill-/, 'pitter-')
  return skillNames().includes(name) ? readFileSync(new URL(`${name}.md`, dir), 'utf8') : undefined
}
