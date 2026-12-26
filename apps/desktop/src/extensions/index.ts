// Chrome extensions. orca's extension bundle (extensions.mjs) is loaded and run only for profiles that turn it on.
// Electron runs extensions only in sessions kept on disk, so for those profiles cookies and site data stay on disk.
import { ExtensionAct, type ExtensionInfo, type ExtensionList, type ExtensionReply } from '@pitter/protocol'
import { dialog, Menu, type BrowserWindow, type DownloadItem, type Session, type WebContents } from 'electron'
import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { pressesMenu } from './accelerator.js'
import type { ExtensionEngine, ExtensionHost, ExtensionLists, ExtensionTab } from './types.js'

type Saved = { partitions: Record<string, string> } & Record<ExtensionLists, Record<string, string[]>>
const EXPECT_MS = 1000
const WEB_STORE = 'https://chromewebstore.google.com/'
const PARTITION = /^persist:pitter-browser-[\w-]+$/

function readSaved(file: string): Saved {
  const none: Saved = { partitions: {}, enabled: {}, pinned: {} }
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return none
    throw e
  }
  const v = JSON.parse(text) as Partial<Saved>
  const parts = Object.entries(v.partitions ?? {})
  if (!parts.every(([, p]) => typeof p === 'string' && PARTITION.test(p))) throw new Error('Unknown format')
  return { partitions: Object.fromEntries(parts), enabled: v.enabled ?? {}, pinned: v.pinned ?? {} }
}

export type ExtensionsWants = Pick<
  ExtensionHost,
  'files' | 'quiet' | 'ko' | 'home' | 'window' | 'openTab' | 'closeTab' | 'showTab' | 'panels' | 'panelKeys'
> & {
  /** The app's data folder. */
  dir: string
  /** The browser handles what comes before and after a profile's session changes. swap changes the session name. */
  move(profile: string, swap: () => Promise<void>): Promise<void>
  labelOf(profile: string): string
}

export type Extensions = ReturnType<typeof createExtensions>

export function createExtensions(o: ExtensionsWants) {
  const file = join(o.dir, 'browser-extensions.json')
  let saved: Saved
  /** If the list could not be read, it is not overwritten and extensions are off for this run. */
  let broken = false
  try {
    saved = readSaved(file)
  } catch {
    console.error('[pitter] Could not read the extension list')
    broken = true
    saved = { partitions: {}, enabled: {}, pinned: {} }
  }
  const save = () => {
    const next = `${file}.next`
    writeFileSync(next, JSON.stringify(saved), { mode: 0o600 })
    renameSync(next, file)
  }
  /** Data of profiles with extensions turned off. Chromium holds it until it quits, so it is deleted at the next start. */
  const sweep = () => {
    if (broken) return
    const folder = join(o.dir, 'Partitions')
    const used = new Set(Object.values(saved.partitions))
    let names: string[] = []
    try {
      names = readdirSync(folder)
    } catch {
      return
    }
    for (const n of names)
      if (n.startsWith('pitter-browser-') && !used.has(`persist:${n}`))
        rmSync(join(folder, n), { recursive: true, force: true })
  }
  sweep()

  const pages = new Map<string, { contents: WebContents; partition: string }>()
  const opened = new Map<string, string>()
  let tabs: ExtensionTab[] = []
  const inside = new WeakSet<WebContents>()
  let making: Session | undefined
  let expiry: NodeJS.Timeout | undefined
  let active: string | undefined
  const placed = new WeakMap<DownloadItem, { path: string } | { name: string }>()

  const profiles = () =>
    Object.entries(saved.partitions).map(([id, partition]) => ({ id, partition, label: o.labelOf(id) }))
  const host: ExtensionHost = {
    ...o,
    profiles,
    ids: (list, profile) => saved[list][profile] ?? [],
    change: (list, next) => {
      const all = next(saved[list])
      saved = { ...saved, [list]: Object.fromEntries(Object.entries(all).filter(([id]) => saved.partitions[id])) }
      save()
    },
    pages: () => [...pages].flatMap(([id, { contents }]) => (contents.isDestroyed() ? [] : [{ id, contents }])),
    tabs: () => tabs.filter((t) => saved.partitions[t.profile]),
    inside: (c) => inside.has(c) || (making !== undefined && c.session === making),
    usesKey: (input) => pressesMenu(Menu.getApplicationMenu(), input),
    placeDownload: (item, at) => void placed.set(item, at),
  }

  let engine: ExtensionEngine | undefined
  let loading: Promise<ExtensionEngine> | undefined
  const load = () =>
    (loading ??= (async () => {
      const m = (await import(pathToFileURL(join(o.files, 'extensions.mjs')).href)) as {
        createEngine(h: ExtensionHost): ExtensionEngine
      }
      const made = m.createEngine(host)
      const w = o.window()
      if (w) made.window(w)
      made.start()
      engine = made
      for (const partition of opened.values()) made.opened(partition)
      for (const [id, p] of pages) made.attached(id, p.contents)
      if (active) made.active(active)
      return made
    })().catch((e: unknown) => {
      console.error('[pitter] Could not start extensions', e)
      loading = undefined
      throw e
    }))

  const partitionOf = (profile: string): string | undefined => saved.partitions[profile]
  /** If the bundle cannot be read, just open pages without extensions. */
  const running = async (): Promise<ExtensionEngine | undefined> => load().catch(() => undefined)

  const use = async (profile: string, on: boolean): Promise<void> => {
    if (on === !!partitionOf(profile)) return
    if (on) {
      await load()
      await o.move(profile, async () => {
        // Data turned off is deleted on the next run, so the same name is not reused.
        const partition = `persist:pitter-browser-${profile}-${randomBytes(4).toString('hex')}`
        saved = { ...saved, partitions: { ...saved.partitions, [profile]: partition } }
        save()
      })
    } else await o.move(profile, () => drop(profile))
  }
  /** Deletes the profile's extension data and removes it from the list. */
  const drop = async (profile: string): Promise<void> => {
    const p = profiles().find((x) => x.id === profile)
    if (!p) return
    const e = await running()
    await e?.drop(p).catch(() => console.error('[pitter] Could not delete extension data'))
    const without = <T>(all: Record<string, T>) =>
      Object.fromEntries(Object.entries(all).filter(([k]) => k !== profile))
    saved = { partitions: without(saved.partitions), enabled: without(saved.enabled), pinned: without(saved.pinned) }
    save()
  }

  const list = async (profile: string): Promise<ExtensionList> => {
    const on = !!partitionOf(profile)
    let extensions: ExtensionInfo[] = []
    let failed = broken
    if (on) {
      const e = await running()
      if (e) extensions = await e.list(profile)
      else failed = true
    }
    return { on, extensions, ...(failed ? { broken: true as const } : {}) }
  }

  /** Things that work even in a profile without extensions on. */
  const setUp = async (
    a: Extract<ExtensionAct, { do: 'use' | 'import' | 'storePage' }>,
    screen: WebContents,
  ): Promise<ExtensionReply> => {
    if (broken && a.do !== 'storePage') return { ok: false, why: 'other' }
    try {
      if (a.do === 'import') {
        const e = await load()
        // Do not move the profile's data to disk when there is nothing to import.
        if (!partitionOf(a.profile) && (await e.importable(a.source, a.from))) await use(a.profile, true)
        return await e.act(a, screen)
      }
      if (a.do === 'use') await use(a.profile, a.on)
      else o.openTab({ profile: a.profile, url: WEB_STORE, active: true })
      return { ok: true }
    } catch (e) {
      return { ok: false, why: 'other', error: e instanceof Error ? e.message : String(e) }
    }
  }
  /** The answer when extensions are not running. */
  const offReply = (what: ExtensionAct['do']): ExtensionReply => {
    if (what === 'bar' || what === 'menu') return null
    return what === 'panels' ? [] : { ok: false, why: 'off' }
  }
  const pickFolder = async (): Promise<string | undefined> => {
    const w = o.window()
    if (!w) return undefined
    const picked = await dialog.showOpenDialog(w, {
      title: o.ko() ? '확장 프로그램 폴더 고르기' : 'Choose an extension folder',
      properties: ['openDirectory'],
    })
    return picked.canceled ? undefined : picked.filePaths[0]
  }

  const act = async (raw: unknown, screen: WebContents): Promise<ExtensionReply> => {
    const parsed = ExtensionAct.safeParse(raw)
    if (!parsed.success) return { ok: false, why: 'other' }
    const a = parsed.data
    if (a.do === 'list') return list(a.profile)
    if (a.do === 'use' || a.do === 'import' || a.do === 'storePage') return setUp(a, screen)
    const needsProfile = 'profile' in a && !partitionOf(a.profile)
    if (needsProfile || !Object.keys(saved.partitions).length) return offReply(a.do)
    const e = await running()
    if (!e) return offReply(a.do)
    if (a.do !== 'unpacked') return e.act(a, screen)
    const path = await pickFolder()
    return path ? e.act({ do: 'folder', profile: a.profile, path }, screen) : { ok: false, why: 'cancelled' }
  }

  const closed = (id: string) => {
    const partition = opened.get(id)
    if (!partition) return
    opened.delete(id)
    engine?.closed(partition, id)
  }

  return {
    partitionOf,
    act,
    drop,
    /** The bundle this session uses. None if extensions are off or still loading. */
    engine: () => engine,
    /** A new app window was created. */
    window: (w: BrowserWindow) => engine?.window(w),
    /** Waits until pages may be opened. Finishes right away for a profile without extensions on. */
    ready: async (profile: string | undefined): Promise<void> => {
      const partition = profile && partitionOf(profile)
      if (partition) await (await running())?.ready(partition)
    },
    /** Makes webContents created meanwhile recognized as Pitter's tab. */
    make: <T extends { webContents: WebContents }>(ses: Session, f: () => T): T => {
      making = ses
      try {
        const made = f()
        inside.add(made.webContents)
        return made
      } finally {
        making = undefined
      }
    },
    /** Next, Electron creates the new window's webContents itself. make finishes it, and if no window appears it is soon forgotten. */
    expect: (ses: Session) => {
      making = ses
      clearTimeout(expiry)
      expiry = setTimeout(() => (making = undefined), EXPECT_MS)
    },
    opened: (id: string, profile: string, contents: WebContents) => {
      const partition = partitionOf(profile)
      if (!partition) return
      pages.set(id, { contents, partition })
      if (opened.get(id) !== partition) {
        closed(id)
        opened.set(id, partition)
        engine?.opened(partition)
      }
      engine?.attached(id, contents)
    },
    /** The page is gone. The tab may remain asleep. */
    gone: (id: string) => void pages.delete(id),
    napped: (id: string) => void (opened.has(id) && engine?.napped(id)),
    /** All of my tabs. Any missing from here was closed. */
    listed: (all: ExtensionTab[]) => {
      tabs = all
      for (const [id, partition] of opened) {
        const tab = all.find((t) => t.id === id)
        if (!tab || partitionOf(tab.profile) !== partition) closed(id)
      }
      engine?.tabsChanged()
    },
    active: (id: string) => {
      active = id
      engine?.active(id)
    },
    /** Downloads for which an extension set the name or location. */
    placeOf: (item: DownloadItem) => placed.get(item),
    /** Origins of the extensions running in this profile. */
    originsOf: (profile: string | undefined): string[] =>
      profile && partitionOf(profile) ? (engine?.installed(profile) ?? []).map((id) => `chrome-extension://${id}`) : [],
    /** Finishes saving extension settings before quitting. */
    close: async (): Promise<void> =>
      void (await engine?.close().catch(() => console.error('[pitter] Could not save extension settings'))),
  }
}
