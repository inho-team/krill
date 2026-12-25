// 크롬 확장 프로그램. 켠 프로필에서만 orca의 확장 묶음(extensions.mjs)을 읽어 돌린다.
// Electron은 확장을 디스크에 두는 세션에서만 돌리므로, 켠 프로필은 쿠키와 사이트 자료가 디스크에 남는다.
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
  if (!parts.every(([, p]) => typeof p === 'string' && PARTITION.test(p))) throw new Error('모르는 형식이다')
  return { partitions: Object.fromEntries(parts), enabled: v.enabled ?? {}, pinned: v.pinned ?? {} }
}

export type ExtensionsWants = Pick<
  ExtensionHost,
  'files' | 'quiet' | 'ko' | 'home' | 'window' | 'openTab' | 'closeTab' | 'showTab' | 'panels' | 'panelKeys'
> & {
  /** 앱의 자료 폴더. */
  dir: string
  /** 프로필의 세션이 바뀌기 전후의 일은 브라우저가 한다. swap이 세션의 이름을 바꾼다. */
  move(profile: string, swap: () => Promise<void>): Promise<void>
  labelOf(profile: string): string
}

export type Extensions = ReturnType<typeof createExtensions>

export function createExtensions(o: ExtensionsWants) {
  const file = join(o.dir, 'browser-extensions.json')
  let saved: Saved
  /** 목록을 읽지 못했으면 덮어쓰지 않고 이번 실행에서는 확장을 쓰지 않는다. */
  let broken = false
  try {
    saved = readSaved(file)
  } catch {
    console.error('[pitter] 확장 프로그램 목록을 읽지 못했다')
    broken = true
    saved = { partitions: {}, enabled: {}, pinned: {} }
  }
  const save = () => {
    const next = `${file}.next`
    writeFileSync(next, JSON.stringify(saved), { mode: 0o600 })
    renameSync(next, file)
  }
  /** 확장을 끈 프로필의 자료. 크로미엄이 끝날 때까지 쥐고 있어 다음에 켤 때 지운다. */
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
      console.error('[pitter] 확장 프로그램을 시작하지 못했다', e)
      loading = undefined
      throw e
    }))

  const partitionOf = (profile: string): string | undefined => saved.partitions[profile]
  /** 묶음을 읽지 못하면 확장 없이 페이지만 연다. */
  const running = async (): Promise<ExtensionEngine | undefined> => load().catch(() => undefined)

  const use = async (profile: string, on: boolean): Promise<void> => {
    if (on === !!partitionOf(profile)) return
    if (on) {
      await load()
      await o.move(profile, async () => {
        // 끈 자료는 다음 실행에서 지워지므로 같은 이름을 다시 쓰지 않는다.
        const partition = `persist:pitter-browser-${profile}-${randomBytes(4).toString('hex')}`
        saved = { ...saved, partitions: { ...saved.partitions, [profile]: partition } }
        save()
      })
    } else await o.move(profile, () => drop(profile))
  }
  /** 프로필의 확장 자료를 지우고 목록에서 뺀다. */
  const drop = async (profile: string): Promise<void> => {
    const p = profiles().find((x) => x.id === profile)
    if (!p) return
    const e = await running()
    await e?.drop(p).catch(() => console.error('[pitter] 확장 프로그램의 자료를 지우지 못했다'))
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

  /** 확장을 켜지 않은 프로필에서도 되는 일. */
  const setUp = async (
    a: Extract<ExtensionAct, { do: 'use' | 'import' | 'storePage' }>,
    screen: WebContents,
  ): Promise<ExtensionReply> => {
    if (broken && a.do !== 'storePage') return { ok: false, why: 'other' }
    try {
      if (a.do === 'import') {
        const e = await load()
        // 가져올 것이 없는데 프로필의 자료를 디스크로 옮기지 않는다.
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
  /** 확장이 돌지 않을 때의 답. */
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
    /** 이 세션이 쓰는 묶음. 확장을 켜지 않았거나 아직 읽는 중이면 없다. */
    engine: () => engine,
    /** 앱의 창이 새로 만들어졌다. */
    window: (w: BrowserWindow) => engine?.window(w),
    /** 페이지를 열어도 될 때까지 기다린다. 확장을 켜지 않은 프로필은 바로 끝난다. */
    ready: async (profile: string | undefined): Promise<void> => {
      const partition = profile && partitionOf(profile)
      if (partition) await (await running())?.ready(partition)
    },
    /** 만드는 동안 생기는 webContents를 Pitter의 탭으로 알아보게 한다. */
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
    /** 이어서 Electron이 새 창의 webContents를 스스로 만든다. make가 끝을 맺고, 창이 생기지 않으면 곧 잊는다. */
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
    /** 페이지가 없어졌다. 탭은 잠든 채 남아 있을 수 있다. */
    gone: (id: string) => void pages.delete(id),
    napped: (id: string) => void (opened.has(id) && engine?.napped(id)),
    /** 내 탭 전부. 여기서 빠진 것은 닫힌 것이다. */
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
    /** 확장이 이름이나 자리를 정해 준 다운로드. */
    placeOf: (item: DownloadItem) => placed.get(item),
    /** 이 프로필에서 도는 확장의 출처. */
    originsOf: (profile: string | undefined): string[] =>
      profile && partitionOf(profile) ? (engine?.installed(profile) ?? []).map((id) => `chrome-extension://${id}`) : [],
    /** 끄기 전에 확장의 설정을 마저 저장한다. */
    close: async (): Promise<void> =>
      void (await engine?.close().catch(() => console.error('[pitter] 확장 프로그램의 설정을 저장하지 못했다'))),
  }
}
