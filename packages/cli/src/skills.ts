import { readdirSync, readFileSync } from 'node:fs'

// After bundling too, reads the skills folder next to pitter.mjs.
const dir = new URL('./skills/', import.meta.url)

export const skillNames = (): string[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.slice(0, -3))
    .sort()

/** Text of a skill. Accepts only names in the list (a path cannot be passed). */
export const skillGuide = (asked: string): string | undefined => {
  // Stubs that are already installed call it by the old name (krill-*).
  const name = asked.replace(/^krill-/, 'pitter-')
  return skillNames().includes(name) ? readFileSync(new URL(`${name}.md`, dir), 'utf8') : undefined
}
