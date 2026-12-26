// Finds other browsers installed on this Mac and their profiles. Adapted and shortened from orca's browser/cookies/sources.
import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'

type Chromium = { id: string; name: string; root: string; service: string; account: string }
/** The profile folder, and the name for finding the cookie key in the keychain. */
export type SourceProfile = { id: string; name: string; account?: string; dir: string }
export type Source = {
  id: string
  name: string
  kind: 'chromium' | 'firefox' | 'safari'
  key?: { service: string; account: string }
  /** The last used one comes first. */
  profiles: SourceProfile[]
}

const chromium = (id: string, name: string, root: string, account = name): Chromium => ({
  id,
  name,
  root,
  account,
  service: `${account} Safe Storage`,
})
const CHROMIUM: Chromium[] = [
  chromium('chrome', 'Google Chrome', 'Google/Chrome', 'Chrome'),
  chromium('edge', 'Microsoft Edge', 'Microsoft Edge'),
  chromium('arc', 'Arc', 'Arc/User Data'),
  chromium('brave', 'Brave', 'BraveSoftware/Brave-Browser'),
  chromium('chromium', 'Chromium', 'Chromium'),
  chromium('comet', 'Comet', 'Comet'),
  { ...chromium('helium', 'Helium', 'net.imput.helium'), service: 'Helium Storage Key' },
  chromium('vivaldi', 'Vivaldi', 'Vivaldi'),
]

const isFile = (path: string) =>
  stat(path).then(
    (s) => s.isFile(),
    () => false,
  )
/** The first of the files that exist. */
export async function firstFile(...paths: string[]): Promise<string | undefined> {
  for (const p of paths) if (await isFile(p)) return p
  return undefined
}
export const chromiumCookies = (dir: string) => firstFile(join(dir, 'Network', 'Cookies'), join(dir, 'Cookies'))

const record = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
/** A name from Local State is used only as a single path segment. */
const isSegment = (s: string) => !!s && s !== '.' && !s.includes('..') && !/[/\\\0]/.test(s)
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

async function findChromium(home: string, b: Chromium): Promise<Source | undefined> {
  const root = join(home, 'Library', 'Application Support', b.root)
  const state = record(
    await readFile(join(root, 'Local State'), 'utf8')
      .then((t) => JSON.parse(t) as unknown)
      .catch(() => undefined),
  )
  const profile = record(state.profile)
  const known = Object.entries(record(profile.info_cache)).filter(([dir]) => isSegment(dir))
  const last = [profile.last_used, ...(Array.isArray(profile.last_active_profiles) ? profile.last_active_profiles : [])]
  const rank = (dir: string) => (last.includes(dir) ? last.indexOf(dir) : last.length)
  const all = (known.length ? known : [['Default', {}] as const])
    .map(([dir, info]) => {
      const account = text(record(info).user_name)
      return {
        id: dir,
        name: text(record(info).name) || dir,
        ...(account ? { account } : {}),
        dir: join(root, dir),
      }
    })
    .sort((a, z) => rank(a.id) - rank(z.id))
  const has = await Promise.all(
    all.map(async (p) => (await chromiumCookies(p.dir)) ?? firstFile(join(p.dir, 'History'))),
  )
  const profiles = all.filter((_p, i) => has[i])
  if (!profiles.length) return undefined
  return { id: b.id, name: b.name, kind: 'chromium', key: { service: b.service, account: b.account }, profiles }
}

/** [ProfileN] in profiles.ini. Relative paths pointing outside this folder are discarded. */
export function readProfilesIni(ini: string, base: string): { name: string; dir: string }[] {
  const all: Record<string, string>[] = []
  let now: Record<string, string> | undefined
  for (const line of ini.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const head = /^\s*\[(.+)\]\s*$/.exec(line)
    if (head) {
      now = /^Profile\d+$/i.test(head[1]!) ? {} : undefined
      if (now) all.push(now)
      continue
    }
    const at = line.indexOf('=')
    if (now && at > 0) now[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim()
  }
  return all.flatMap(({ path = '', isrelative, name }) => {
    if (!path || path.includes('\0') || path.split('/').includes('..')) return []
    if ((isrelative === '1') === isAbsolute(path)) return []
    const dir = resolve(base, path)
    if (isrelative === '1' && !dir.startsWith(resolve(base) + sep)) return []
    return [{ name: name || basename(dir), dir }]
  })
}

async function findFirefox(home: string): Promise<Source | undefined> {
  const base = join(home, 'Library', 'Application Support', 'Firefox')
  const listed = readProfilesIni(await readFile(join(base, 'profiles.ini'), 'utf8').catch(() => ''), base)
  const folders = await readdir(join(base, 'Profiles'), { withFileTypes: true }).catch(() => [])
  for (const f of folders) {
    const dir = join(base, 'Profiles', f.name)
    if (f.isDirectory() && !listed.some((p) => p.dir === dir))
      listed.push({ name: f.name.split('.').slice(1).join('.') || f.name, dir })
  }
  const has = await Promise.all(
    listed.map((p) => firstFile(join(p.dir, 'cookies.sqlite'), join(p.dir, 'places.sqlite'))),
  )
  const rank = (dir: string) => (dir.includes('default-release') ? 0 : dir.includes('default') ? 1 : 2)
  const profiles = listed
    .filter((_p, i) => has[i])
    .sort((a, z) => rank(basename(a.dir)) - rank(basename(z.dir)))
    .map((p) => ({ id: basename(p.dir), ...p }))
  return profiles.length ? { id: 'firefox', name: 'Firefox', kind: 'firefox', profiles } : undefined
}

export const safariCookies = (home: string) => [
  join(home, 'Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies'),
  join(home, 'Library/Cookies/Cookies.binarycookies'),
]
export const safariHistory = (home: string) => join(home, 'Library', 'Safari', 'History.db')

/** For Safari, without full disk access it is not even possible to know whether the file exists, so check only the folder. */
async function findSafari(home: string): Promise<Source | undefined> {
  const has = await stat(join(home, 'Library', 'Safari')).then(
    () => true,
    (e: NodeJS.ErrnoException) => e.code === 'EPERM' || e.code === 'EACCES',
  )
  if (!has && !(await firstFile(...safariCookies(home)))) return undefined
  return { id: 'safari', name: 'Safari', kind: 'safari', profiles: [{ id: 'default', name: 'Safari', dir: home }] }
}

export async function findSources(home: string): Promise<Source[]> {
  const all = await Promise.all([...CHROMIUM.map((b) => findChromium(home, b)), findFirefox(home), findSafari(home)])
  return all.filter((s) => s !== undefined)
}
