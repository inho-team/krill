// The list for choosing a saved login. It is placed separately over the page, so the page cannot see or click it.
import { WebContentsView, type BrowserWindow } from 'electron'

export type ListRow = { id: string; name: string; host?: string }
export type ListGroup = { title: string; rows: ListRow[] }
type Box = { x: number; y: number; width: number; height: number }

const ROW = 32
const TALL_ROW = 44
const TITLE = 26
const EDGE = 5
const WIDTH = 288
const MAX_HEIGHT = 280
const GAP = 4
/** Keeps a page from showing the list right where it made the user click, so that one gets chosen at once. */
const GUARD_MS = 500

const PAGE = `<!doctype html><meta charset=utf-8>
<meta http-equiv=Content-Security-Policy content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1c1c1e;--dim:#6b6b70;--on:#ececef;--line:#d8d8dc}
@media(prefers-color-scheme:dark){:root{--bg:#232326;--fg:#ededee;--dim:#9a9aa0;--on:#37373b;--line:#45454a}}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);font:12.5px system-ui;user-select:none;cursor:default}
#list{height:100%;overflow-y:auto;padding:${EDGE - 1}px;border:1px solid var(--line);border-radius:8px;outline:none}
h2{height:${TITLE}px;margin:0;padding:0 8px;font-size:11.5px;font-weight:600;line-height:${TITLE}px;color:var(--dim)}
[role=option]{display:flex;flex-direction:column;justify-content:center;height:${ROW}px;padding:0 8px;border-radius:5px}
[role=option].tall{height:${TALL_ROW}px}
[role=option][aria-selected=true]{background:var(--on)}
span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;color:var(--dim)}
</style><div id=list role=listbox tabindex=0></div><script>
let done=()=>{},rows=[],at=0
const list=document.querySelector('#list')
const mark=(i,scroll)=>{at=(i+rows.length)%rows.length;rows.forEach((r,n)=>r.setAttribute('aria-selected',n===at));if(scroll)rows[at].scrollIntoView({block:'nearest'})}
const show=(groups)=>new Promise((r)=>{
  done(null);done=r;list.replaceChildren();rows=[];list.ariaLabel=groups[0].title
  const from=performance.now()
  for(const g of groups){
    const h=document.createElement('h2');h.textContent=g.title;list.append(h)
    for(const x of g.rows){
      const o=document.createElement('div'),n=document.createElement('span');o.setAttribute('role','option')
      n.textContent=x.name;o.append(n);o.dataset.id=x.id
      if(x.host){const s=document.createElement('small');s.textContent=x.host;o.append(s);o.className='tall'}
      const i=rows.push(o)-1;list.append(o)
      o.onmousemove=()=>mark(i)
      o.onmousedown=(e)=>{e.preventDefault();if(e.isTrusted&&e.button===0&&performance.now()-from>=${GUARD_MS})r(x.id)}
    }
  }
  list.scrollTop=0;mark(0)
})
const enter=()=>{list.focus();mark(at,true)}
addEventListener('keydown',(e)=>{
  if(e.key==='ArrowDown')mark(at+1,true);else if(e.key==='ArrowUp')mark(at-1,true)
  else if((e.key==='Enter'||e.key===' ')&&!e.repeat)done(rows[at].dataset.id)
  else if(e.key==='Escape'||e.key==='Tab')done(null);else return
  e.preventDefault()
})
</script>`

export function createList() {
  let view: WebContentsView | undefined
  let loaded: Promise<void> | undefined
  let on: BrowserWindow | undefined
  /** Goes up each time it is shown. Filters out late answers from an earlier list. */
  let turn = 0
  let entered = false
  const make = () => {
    if (view && !view.webContents.isDestroyed()) return view
    view = new WebContentsView({
      webPreferences: { partition: 'pitter-password-list', sandbox: true, contextIsolation: true },
    })
    const wc = view.webContents
    view.setBorderRadius(8)
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-navigate', (e) => e.preventDefault())
    wc.on('blur', hide)
    loaded = wc.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`)
    return view
  }
  const hide = () => {
    if (!on) return
    turn++
    const w = on
    on = undefined
    entered = false
    if (view && !w.isDestroyed()) w.contentView.removeChildView(view)
  }
  return {
    hide,
    get open() {
      return !!on
    },
    get focused() {
      return entered || (!!on && !!view && !view.webContents.isDestroyed() && view.webContents.isFocused())
    },
    /** Enters the list with the arrow keys. */
    enter: () => {
      if (!on || !view) return
      entered = true
      view.webContents.focus()
      void view.webContents.executeJavaScript('enter()').catch(() => {})
    },
    /** Shown below field, or above it if there is no room. undefined if closed without choosing. */
    pick: async (w: BrowserWindow, page: Box, field: Box, groups: ListGroup[]): Promise<string | undefined> => {
      hide()
      const v = make()
      const mine = ++turn
      await loaded
      if (mine !== turn || w.isDestroyed()) return undefined
      const wants = groups.reduce(
        (n, g) => n + TITLE + g.rows.reduce((m, r) => m + (r.host ? TALL_ROW : ROW), 0),
        2 * EDGE,
      )
      const below = page.y + page.height - (field.y + field.height + GAP)
      const above = field.y - GAP - page.y
      const under = below >= Math.min(wants, MAX_HEIGHT) || below >= above
      const height = Math.round(Math.min(wants, MAX_HEIGHT, under ? below : above))
      const width = Math.round(Math.min(WIDTH, page.width))
      // Not shown if the field is out of view.
      if (height < TITLE + ROW || field.y + field.height <= page.y || field.y >= page.y + page.height) return undefined
      v.setBounds({
        x: Math.round(Math.min(Math.max(field.x, page.x), page.x + page.width - width)),
        y: Math.round(under ? field.y + field.height + GAP : field.y - GAP - height),
        width,
        height,
      })
      w.contentView.addChildView(v)
      on = w
      const id: unknown = await v.webContents
        .executeJavaScript(`show(${JSON.stringify(groups).replaceAll('<', '\\u003c')})`)
        .catch(() => null)
      if (mine !== turn) return undefined
      hide()
      return typeof id === 'string' ? id : undefined
    },
  }
}
export type PickList = ReturnType<typeof createList>
