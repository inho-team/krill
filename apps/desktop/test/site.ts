import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { DESIGN_PAGES } from './design-pages.js'

const FIXTURES: Record<string, string> = {
  ...DESIGN_PAGES,
  // Elements to pick. A press is left in the title.
  '/pick': `<!doctype html><title>Pick</title><body style="margin:0;height:3000px" onclick="document.title='Pressed'">
    <button id=buy style="position:absolute;left:40px;top:40px;width:200px;height:60px;background:rgb(200,0,0);border:0">Buy</button>
    <form id=f style="position:absolute;left:40px;top:140px;width:300px;height:60px;margin:0"><input id=pw type=text value=hunter2 autocomplete=current-password></form>
    <form id=f2 style="position:absolute;left:400px;top:40px;width:200px;height:60px;margin:0"><label>비밀번호 <input value=hunter3></label></form>
    <form id=f3 style="position:absolute;left:400px;top:140px;width:200px;height:60px;margin:0"><input name=user_passwd value=hunter4></form>
    <form id=f4 style="position:absolute;left:400px;top:240px;width:200px;height:60px;margin:0"><input name=nickname value=krill></form>
    <iframe src="OTHER/pick-inner" style="position:absolute;left:40px;top:240px;width:300px;height:100px;border:0"></iframe>
    <button id=low style="position:absolute;left:40px;top:2000px;width:200px;height:60px;background:rgb(0,0,200);border:0">Below</button>`,
  '/tools': `<!doctype html><meta name=viewport content="width=device-width"><title>Tools</title><body style="margin:0;height:2000px"><p>apple pear apple</p><p>apple</p>
    <a id=l href="/?t=link" style="position:absolute;left:0;top:200px;width:200px;height:60px">Link</a>
    <div id=full style="width:100px;height:40px;background:#ccc">Full</div>
    <script>window.info=()=>JSON.stringify([innerWidth,innerHeight,devicePixelRatio,matchMedia('(prefers-color-scheme: dark)').matches,navigator.maxTouchPoints>0])</script>`,
  // A page that shows dialogs. It also has an icon, a wide table, and sound.
  '/ask': `<!doctype html><title>Asks</title><link rel=icon href="/icon.svg"><body style="margin:0">
    <a id=link href="/?t=linked" style="position:absolute;left:0;top:0;width:200px;height:60px">Link</a>
    <div style="margin-top:80px;width:3000px;height:20px;background:#ccc"></div>
    <iframe src="OTHER/ask-inner"></iframe>
    <script>window.beep=()=>{const a=new AudioContext(),o=a.createOscillator();o.connect(a.destination);o.start();window.hush=()=>a.close()}</script>`,
  '/ask-inner': `<!doctype html><script>addEventListener('message',()=>parent.postMessage(confirm('Inner'),'*'))</script>`,
  '/pick-inner': `<!doctype html><body style="margin:0"><button id=in style="position:absolute;left:20px;top:20px;width:120px;height:40px;background:rgb(0,160,0);border:0">In</button>`,
  // A sign-in to finish on the phone. It goes through text, password, list, date, confirm dialog, popup, and a cross-origin list.
  '/signin': `<!doctype html><meta name=viewport content="width=device-width"><title>Sign in</title>
    <body style="margin:0;height:2400px"><style>.f{position:absolute;left:20px;width:300px;height:44px;box-sizing:border-box}</style>
    <input class=f style="top:20px" id=user aria-label=Username><input class=f style="top:80px" id=pw type=password aria-label=Password>
    <select class=f style="top:140px" id=area aria-label=Area><option>Seoul<option>Busan<option disabled>Jeju</select>
    <input class=f style="top:200px" id=day type=date aria-label=Birthday>
    <iframe class=f style="top:260px;border:0" src="OTHER/frame-select"></iframe>
    <button class=f style="top:320px" id=go onclick="if(confirm('Sign in?'))location='/login?as='+encodeURIComponent([user.value,pw.value.length,area.value,day.value].join('/'))">Sign in</button>
    <button class=f style="top:380px" id=pop onclick="window.open('/?t=popup')">Popup</button>
    <input class=f style="top:440px" id=file type=file aria-label=File>
    <script>addEventListener('change',e=>window.changed=(window.changed||'')+e.target.id+' ',true)</script>`,
  '/frame-select': `<!doctype html><body style="margin:0"><select id=inner style="width:300px;height:44px" onchange="parent.postMessage(this.value,'*')"><option>A<option>B</select>`,
  // Records all input received.
  '/control': `<title>control</title><body><button id=b style="width:200px;height:60px">Press</button>
    <div id=d draggable=false style="width:200px;height:60px;background:#ccc">Drag</div><input id=i aria-label=Field>
    <button id=a onclick="document.title='answer '+confirm('Continue?')">Ask</button>
    <button id=w onclick="window.open('/?t=popup')">Popup</button>
    <button id=g onclick="navigator.geolocation.getCurrentPosition(()=>0,(e)=>{document.title='location '+e.code})">Location</button>
    <script>window.log=[];for(const t of ['mousedown','mouseup','click','keydown','input','drop'])
      addEventListener(t,(e)=>log.push(t+(e.target.id?' '+e.target.id:'')),true)</script>`,
  '/form': `<!doctype html><title>Join</title><form onsubmit="event.preventDefault();
      const d=new FormData(this);out.textContent='Saved '+JSON.stringify([...d].map(([k,v])=>[k,v.name??v]))">
    <label>Name <input name=name></label><label>Password <input name=pw type=password></label>
    <label>Bio <textarea name=bio></textarea></label><label>Date <input name=day type=date></label>
    <label>Plan <select name=plan><option value=f>Free<option value=p>Paid plan</select></label>
    <label><input name=ok type=checkbox> Agree</label><label>Photo <input name=file type=file></label>
    <div id=rich contenteditable role=textbox aria-label=Memo style="border:1px solid">Old</div>
    <button>Save</button></form><p id=out></p>`,
  '/deep': `<!doctype html><title>Deep</title><body style="height:3000px">
    <iframe title=Same src="/inner?same" style="margin-top:40px;border:5px solid"></iframe>
    <iframe title=Other src="OTHER/inner?other" style="border:7px solid;padding:3px"></iframe><x-box></x-box>
    <button style="position:absolute;top:2500px" onclick="document.title='Far away pressed'">Far away</button>
    <script>customElements.define('x-box',class extends HTMLElement{connectedCallback(){
      this.attachShadow({mode:'open'}).innerHTML='<button id=sh>Shade</button>'
      this.shadowRoot.querySelector('button').onclick=()=>document.title='Shade pressed'}})</script>`,
  '/inner': `<!doctype html><body style="height:1200px"><input aria-label=Innerfield><button style="margin-top:500px;display:block"
    onclick="this.textContent='Inside pressed '+event.isTrusted">Inside</button>`,
  '/tricky': `<!doctype html><title>Tricky</title><button style="position:absolute;top:10px;left:10px">Covered</button>
    <div id=cover style="position:absolute;top:0;left:0;width:200px;height:60px;background:#ccc">Cover</div>
    <div style="margin-top:100px"><button disabled>Turned off</button><button>Same name</button><button>Same name</button>
    <button onclick="setTimeout(()=>document.body.insertAdjacentHTML('beforeend','<button>Arrived late</button>'),600)">Load</button>
    <button onclick="alert('Really?');document.title='Answered'">Alert</button>
    <button onclick="document.title=confirm('Delete?')?'Deleted':'Not deleted'">Confirm</button>
    <button onclick="window.open('/form')">New window</button><a href="/form">Go</a>
    <button onclick="this.remove()">Vanish</button><button onclick="print();document.title='After print'">Print</button>
    <button onclick="getSelection().selectAllChildren(document.body);document.title='copy '+document.execCommand('copy')">Copy</button>
    <label>File <input type=file></label><input aria-label=Field oninput="document.title='field '+this.value" onkeydown="if(event.key==='Enter')document.title='enter'">
    <div id=d draggable=true ondragstart="event.dataTransfer.setData('text','42')">Drag me</div>
    <div id=z role=region aria-label=Dropzone style="height:60px;background:#eee" ondragover="event.preventDefault()"
      ondrop="event.preventDefault();this.textContent='dropped '+event.dataTransfer.getData('text')"></div></div>`,
  // New windows that show a dialog as soon as they open or try to print by themselves. The title says whether the original function remains.
  '/nag': `<!doctype html><title>Nag</title><script>alert('Your login has expired');document.title='After answer'</script><p>Main text</p>`,
  '/receipt': `<!doctype html><script>document.title='print '+/native/.test(String(window.print))</script>`,
  '/windows': `<!doctype html><title>Opener</title><button onclick="window.open('/nag')">Alert window</button>
    <button onclick="window.open('/receipt')">Receipt</button>
    <button onclick="const w=window.open('');document.title='empty window '+[w.print,w.document.execCommand].map(f=>/native/.test(String(f)))">Empty window</button>`,
  '/traps': `<!doctype html><title>Traps</title><div style="position:relative;height:120px;width:300px">
    <iframe title=In src="/trapped" style="width:300px;height:120px;border:0"></iframe>
    <div id=banner style="position:absolute;inset:0;background:#ccc" onclick="document.title='Banner pressed'">Agreed</div></div>
    <div style="position:relative;height:120px;width:300px">
    <iframe title=Out src="OTHER/trapped" style="width:300px;height:120px;border:0"></iframe>
    <div id=far style="position:absolute;inset:0;background:#ddd" onclick="document.title='Banner pressed'">Agreed</div></div>
    <button id=del onclick="document.title='Deleted'">Delete</button><button id=save disabled>Disabled save</button>
    <div id=plain>Text only</div>`,
  '/trapped': `<!doctype html><body style="margin:0"><button style="width:200px;height:80px">Inside</button>`,
  '/pickers': `<!doctype html><title>Pickers</title><select id=s aria-label=Plan><option>Free<option>Paid</select>
    <label>Color <input id=c type=color value="#112233"></label><input id=d type=date><input id=l list=dl>
    <datalist id=dl><option>A<option>B</datalist>
    <select id=m multiple size=2><option>One<option>Two</select>
    <button id=p onclick="for(const i of [s,c,d]){try{i.showPicker()}catch(e){}}document.title='Tried to open'">Open</button>`,
  '/many': `<!doctype html><title>Many</title>${Array.from({ length: 1000 }, (_, i) => `<button>Button ${i}</button>`).join('')}`,
}

/** Local site for browser tests. Does not depend on external sites. */
export async function startSite(): Promise<{
  url: string
  hits: string[]
  stalled: Set<string>
  open(): number
  close(): Promise<void>
}> {
  const hits: string[] = []
  const stalled = new Set<string>()
  let open = 0
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    hits.push(u.pathname + u.search)
    // A server that does not answer.
    if (stalled.has(u.pathname)) return
    const fixed = FIXTURES[u.pathname]
    if (fixed) {
      const other = `http://localhost:${(server.address() as AddressInfo).port}`
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(fixed.replaceAll('OTHER', other))
      return
    }
    if (u.pathname === '/login') {
      const who = encodeURIComponent(u.searchParams.get('as') ?? '')
      res
        .writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'set-cookie': [`sid=${who}; HttpOnly; Path=/; SameSite=Lax; Max-Age=3600`, `seen=${who}; Path=/`],
        })
        .end(`<title>login</title><script>localStorage.token = '${who}'</script>`)
      return
    }
    if (u.pathname === '/me') {
      const sid = /(?:^|; )sid=([^;]*)/.exec(req.headers.cookie ?? '')?.[1] ?? 'none'
      const title = `document.title = '${sid} ' + (localStorage.token ?? 'none')`
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<body><script>${title}</script>`)
      return
    }
    if (u.pathname === '/icon.svg') {
      res
        .writeHead(200, { 'content-type': 'image/svg+xml' })
        .end(
          '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="red"/></svg>',
        )
      return
    }
    // The username is kim and the password is 열쇠.
    if (u.pathname === '/secret') {
      if (req.headers.authorization !== `Basic ${Buffer.from('kim:열쇠').toString('base64')}`)
        res.writeHead(401, { 'www-authenticate': 'Basic realm="s", charset="UTF-8"' }).end('<title>Blocked</title>')
      else res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<title>Secret</title>')
      return
    }
    if (u.pathname === '/ua') {
      const sent = JSON.stringify([req.headers['user-agent']])
      res
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end(`<title>Who</title><script>window.sent=${sent};window.seen=navigator.userAgent</script>`)
      return
    }
    if (u.pathname === '/redirect') {
      res.writeHead(302, { location: u.searchParams.get('to') ?? '/' }).end()
      return
    }
    if (u.pathname === '/file') {
      res
        .writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="note.txt"' })
        .end('content')
      return
    }
    if (u.pathname === '/slow') {
      setTimeout(() => res.writeHead(200, { 'content-type': 'text/html' }).end('<title>slow</title>'), 1500)
      return
    }
    if (u.pathname === '/slow-file') {
      // A download that never ends. Sends a little at a time until the receiver disconnects.
      open++
      res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="a.zip"' })
      const tick = setInterval(() => res.write('x'.repeat(1024)), 50)
      res.on('close', () => {
        clearInterval(tick)
        open--
      })
      return
    }
    const title = u.searchParams.get('t') ?? u.pathname
    res
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end(`<!doctype html><title>${title}</title><body style="background:#2563eb;color:#fff"><h1>${title}</h1></body>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    hits,
    stalled,
    open: () => open,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections()
        server.close(() => r())
      }),
  }
}
