// Saves and fills logins in my tabs. Takes messages only from the page's top frame and trusts only the origin Electron knows.
// Ported from orca's browser-password-{guest-service,save-prompts,picker-keyboard}.ts.
import {
  PasswordAct,
  type PasswordFail,
  type PasswordMerge,
  type PasswordOffer,
  type PasswordPrefs,
  type PasswordReply,
  type PasswordRow,
} from '@pitter/protocol'
import { clipboard, type BrowserWindow, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import type { Cipher } from '../login-store.js'
import { parseCsv } from './csv.js'
import { createList, type ListGroup } from './list.js'
import {
  PASSWORD_FILL,
  PASSWORD_SAYS,
  PASSWORD_WATCH,
  readSays,
  type Fill,
  type Focus,
  type Watch,
} from './messages.js'
import type { Owner } from './owner.js'
import { LoginTracker, type Worked } from './tracker.js'
import { decideSave, isElsewhere, Vault, VaultError, webOrigin } from './vault.js'

const OFFER_MS = 5 * 60_000
const CLIPBOARD_MS = 60_000
/** The page reports leaving even while focus moves to the list. */
const LEAVE_MS = 120
/** Focus that arrives when closing the list and returning to the page is not a new choice. */
const RETURN_MS = 400

type Box = { x: number; y: number; width: number; height: number }
/** away: a page that opens another device's localhost. */
export type PasswordPage = { id: string; jar: string; away: boolean; wc: WebContents; placed(): boolean; bounds(): Box }
type Offered = { offer: PasswordOffer; jar: string; password: string; existing?: string; timer: NodeJS.Timeout }

export function createPasswords(o: {
  window: () => BrowserWindow | undefined
  ko: () => boolean
  cipher: Cipher | undefined
  file: (jar: string) => string
  prefsFile: string
  owner: Owner
  /** The store of the profile chosen by the screen. None if the name is odd. */
  jarOf: (profile: string) => string | undefined
  /** The login asked about saving has changed. */
  offers: (all: PasswordOffer[]) => void
  /** The chosen login could not be filled into the page. */
  unfilled: (pageId: string) => void
}) {
  const vaults = new Map<string, Vault>()
  const vaultOf = (jar: string) => {
    let v = vaults.get(jar)
    if (!v) vaults.set(jar, (v = new Vault(o.file(jar), o.cipher)))
    return v
  }
  const list = createList()
  const say = (ko: string, en: string) => (o.ko() ? ko : en)

  let prefs: PasswordPrefs = { offer: true, confirmFill: false }
  try {
    const saved = JSON.parse(readFileSync(o.prefsFile, 'utf8')) as Partial<PasswordPrefs>
    prefs = { offer: saved.offer !== false, confirmFill: saved.confirmFill === true }
  } catch {
    // Never changed yet.
  }

  // ── Asking to save ──
  const offers = new Map<string, Offered>()
  const tell = () => o.offers([...offers.values()].map((x) => x.offer))
  const close = (match: (x: Offered) => boolean) => {
    for (const [id, x] of offers) {
      if (!match(x)) continue
      clearTimeout(x.timer)
      offers.delete(id)
    }
    tell()
  }
  const worked = (p: PasswordPage, { origin, typed, username }: Worked) => {
    if (isElsewhere(p.away, origin)) return
    const vault = vaultOf(p.jar)
    const password = typed.newPassword ?? typed.password
    if (vault.state !== 'ready' || !password || !webOrigin(origin)) return
    const choice = decideSave(vault.match(origin).exact, { username, password, kind: typed.kind })
    if (choice.to === 'none') return void (choice.used && vault.used(choice.used).catch(() => {}))
    if (!prefs.offer || vault.isNever(origin)) return
    close((x) => x.offer.pageId === p.id)
    const id = randomUUID()
    offers.set(id, {
      offer: { id, pageId: p.id, origin, username: choice.username, mode: choice.to },
      jar: p.jar,
      password,
      ...(choice.to === 'update' ? { existing: choice.id } : {}),
      timer: setTimeout(() => close((x) => x.offer.id === id), OFFER_MS),
    })
    tell()
  }
  const answer = async (a: Extract<PasswordAct, { do: 'answer' }>) => {
    const x = offers.get(a.id)
    if (!x) throw new VaultError('gone')
    const vault = vaultOf(x.jar)
    const { origin } = x.offer
    if (a.to === 'never') await vault.never(origin, true)
    if (a.to === 'save') {
      const username = a.username.trim()
      // If editing the username made it equal to an existing one, replace that one.
      const id = x.existing ?? vault.match(origin).exact.find((e) => e.username === username)?.id
      if (id) await vault.edit(id, { password: x.password })
      else await vault.add({ origin, username, password: x.password })
    }
    close((y) => y === x)
  }

  // ── Pages ──
  const attach = (p: PasswordPage) => {
    const { wc } = p
    const tracker = new LoginTracker((w) => worked(p, w))
    let leaving: NodeJS.Timeout | undefined
    let ignore = 0
    /** What is waiting for the fill result. */
    let filling: { id: string; login: string } | undefined
    /** The list shown by this page is open. */
    let shown = false
    const hide = () => {
      clearTimeout(leaving)
      if (shown) list.hide()
      shown = false
    }
    const originNow = () => (wc.isDestroyed() ? '' : (wc.mainFrame.origin ?? ''))

    const offerFill = async (origin: string, { field, box, viewport }: Focus) => {
      if (isElsewhere(p.away, origin)) return
      const w = o.window()
      const vault = vaultOf(p.jar)
      // Keeps a page that focuses its own fields from showing the list while the user types in the Pitter screen, such as the address bar.
      if (!w || !p.placed() || w.webContents.isFocused() || vault.state !== 'ready' || viewport <= 0) return
      const { exact, near } = vault.match(origin)
      if (!exact.length && !near.length) return hide()
      const name = (u: string) => u || say('(아이디 없음)', '(no username)')
      const groups: ListGroup[] = []
      if (exact.length)
        groups.push({
          title: say('저장한 로그인', 'Saved logins'),
          rows: exact.map((e) => ({ id: e.id, name: name(e.username) })),
        })
      if (near.length)
        groups.push({
          title: say('이 사이트의 다른 로그인', 'Other logins on this site'),
          rows: near.map((e) => ({ id: e.id, name: name(e.username), host: new URL(e.origin).host })),
        })
      const page = p.bounds()
      const scale = page.width / viewport
      const at = {
        x: page.x + box.x * scale,
        y: page.y + box.y * scale,
        width: box.width * scale,
        height: box.height * scale,
      }
      clearTimeout(leaving)
      shown = true
      const id = await list.pick(w, page, at, groups)
      if (!id) return
      shown = false
      await fill(origin, field, id)
    }
    const fill = async (origin: string, field: string, id: string) => {
      const login = vaultOf(p.jar).find(id)
      if (!login) return
      const site = new URL(origin).host
      const why = say(`${site}에 저장한 비밀번호를 채우려고 해요`, `fill a saved password on ${site}`)
      if (prefs.confirmFill && !(await o.owner.confirm(why, true))) return
      // If it navigated to another site between choosing and confirming, do not give it.
      if (wc.isDestroyed() || !p.placed() || originNow() !== origin) return
      ignore = Date.now() + RETURN_MS
      wc.focus()
      filling = { id: randomUUID(), login: id }
      wc.mainFrame.send(PASSWORD_FILL, {
        id: filling.id,
        field,
        username: login.username,
        password: login.password,
      } satisfies Fill)
    }

    wc.ipc.on(PASSWORD_SAYS, (e, raw: unknown) => {
      const frame = e.senderFrame
      const m = readSays(raw)
      if (!m || !frame || frame !== wc.mainFrame) return
      const origin = webOrigin(frame.origin)
      if (!origin) return
      if (m.say === 'typed') tracker.type(origin, m.typed)
      else if (m.say === 'submitted') {
        hide()
        tracker.submit(origin, m.typed)
      } else if (m.say === 'gone') tracker.gone(m.form)
      else if (m.say === 'forms') tracker.see(m.forms)
      else if (m.say === 'focus') {
        if (Date.now() > ignore) void offerFill(origin, m.focus)
      } else if (m.say === 'blur') {
        clearTimeout(leaving)
        if (!m.left) hide()
        else leaving = setTimeout(() => !list.focused && hide(), LEAVE_MS)
      } else if (m.say === 'filled' && filling?.id === m.id) {
        if (m.ok)
          void vaultOf(p.jar)
            .used(filling.login)
            .catch(() => {})
        else o.unfilled(p.id)
        filling = undefined
      }
    })
    wc.on('before-input-event', (e, k) => {
      if (k.type !== 'keyDown' || !shown || !list.open || k.control || k.meta || k.alt || k.shift) return
      if (k.key === 'ArrowDown') {
        e.preventDefault()
        list.enter()
      } else if (k.key === 'Escape') {
        e.preventDefault()
        hide()
      }
    })
    wc.on('did-start-navigation', (d) => {
      if (!d.isMainFrame || d.isSameDocument) return
      hide()
      tracker.leave(!!d.initiator)
    })
    wc.on('did-navigate', (_e, _url, status) => tracker.arrive(status))
    wc.on('did-fail-load', (_e, _code, _text, _url, isMain) => isMain && tracker.drop())
    wc.on('dom-ready', () => {
      tracker.ready()
      if (!o.cipher || !webOrigin(originNow())) return
      void vaultOf(p.jar).ready()
      wc.mainFrame.send(PASSWORD_WATCH, { forms: tracker.waiting } satisfies Watch)
    })
    wc.on('destroyed', () => {
      tracker.drop()
      hide()
      close((x) => x.offer.pageId === p.id)
    })
    return { hide }
  }

  // ── Requests from the screen ──
  const copy = async (password: string) => {
    await clipboard.writeText(password)
    // If something else was copied meanwhile, leave it alone.
    setTimeout(() => {
      void clipboard
        .readText()
        .then((now) => now === password && clipboard.clear())
        .catch(() => {})
    }, CLIPBOARD_MS).unref()
  }
  const setPrefs = async (a: Extract<PasswordAct, { do: 'prefs' }>) => {
    const next = { offer: a.offer ?? prefs.offer, confirmFill: a.confirmFill ?? prefs.confirmFill }
    // Only the owner can turn off asking before filling.
    if (prefs.confirmFill && !next.confirmFill) await confirm('비밀번호 설정을 바꾸려고 해요', 'change this setting')
    prefs = next
    writeFileSync(o.prefsFile, JSON.stringify(prefs), { mode: 0o600 })
  }
  const originOf = (site: string): string => {
    const origin = webOrigin(site.includes('://') ? site : `https://${site}`)
    if (!origin) throw new VaultError('bad_site')
    return origin
  }
  const reveal = async (a: Extract<PasswordAct, { do: 'show' | 'copy' }>, vault: ReturnType<typeof vaultOf>) => {
    if (a.do === 'show') await confirm('저장한 비밀번호를 보려고 해요', 'show a saved password')
    else await confirm('저장한 비밀번호를 복사하려고 해요', 'copy a saved password')
    const login = vault.find(a.id)
    if (!login) throw new VaultError('gone')
    return a.do === 'show' ? { password: login.password, note: login.note ?? '' } : copy(login.password)
  }
  const run = async (a: PasswordAct): Promise<unknown> => {
    if (a.do === 'offers') return [...offers.values()].map((x) => x.offer)
    if (a.do === 'answer') return answer(a)
    if (a.do === 'prefs') return setPrefs(a)
    const jar = o.jarOf(a.profile)
    if (!jar) throw new VaultError('unavailable')
    const vault = vaultOf(jar)
    // Even while waiting for the keychain dialog, the screen shows that state.
    if (a.do === 'list') {
      await Promise.race([vault.ready(), new Promise((r) => setTimeout(r, 300))])
      return { state: vault.state, ...vault.list(), prefs, check: await o.owner.check() }
    }
    if (a.do === 'startOver') return vault.startOver()
    if (vault.state !== 'ready') throw new VaultError('unavailable')
    switch (a.do) {
      case 'add':
        return vault.add({ ...a, origin: originOf(a.site.trim()) })
      case 'edit':
        return vault.edit(a.id, a)
      case 'remove':
        return vault.remove(a.id)
      case 'askAgain':
        return vault.never(a.origin, false)
      case 'removeAll':
        await confirm('저장한 비밀번호를 모두 지우려고 해요', 'delete all saved passwords', true)
        return vault.removeAll()
      case 'csv': {
        const { rows, invalid } = parseCsv(a.text)
        const done = await vault.merge(rows)
        return { ...done, invalid: done.invalid + invalid }
      }
      case 'show':
      case 'copy':
        return reveal(a, vault)
    }
  }
  const confirm = async (ko: string, en: string, always = false) => {
    if (!(await o.owner.confirm(say(ko, en), always))) throw new VaultError('denied')
  }

  return {
    attach,
    act: async (raw: unknown): Promise<PasswordReply | { failed: PasswordFail }> => {
      const a = PasswordAct.safeParse(raw)
      if (!a.success) return { failed: 'unavailable' }
      try {
        return ((await run(a.data)) ?? {}) as PasswordReply
      } catch (e) {
        // Text of other errors may contain values, so it is not logged.
        return { failed: e instanceof VaultError ? e.why : 'unavailable' }
      }
    },
    merge: async (rows: PasswordRow[], jar: string): Promise<PasswordMerge | undefined> => {
      const vault = vaultOf(jar)
      await vault.ready()
      return vault.state === 'ready' ? vault.merge(rows) : undefined
    },
    drop: (jar: string) => {
      close((x) => x.jar === jar)
      vaultOf(jar).drop()
      vaults.delete(jar)
    },
  }
}
export type Passwords = ReturnType<typeof createPasswords>
