import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { DESIGN_PAGES } from './design-pages.js'

const FIXTURES: Record<string, string> = {
  ...DESIGN_PAGES,
  // 고를 요소. 눌리면 제목에 남는다.
  '/pick': `<!doctype html><title>고르기</title><body style="margin:0;height:3000px" onclick="document.title='눌림'">
    <button id=buy style="position:absolute;left:40px;top:40px;width:200px;height:60px;background:rgb(200,0,0);border:0">사기</button>
    <form id=f style="position:absolute;left:40px;top:140px;width:300px;height:60px;margin:0"><input id=pw type=text value=hunter2 autocomplete=current-password></form>
    <form id=f2 style="position:absolute;left:400px;top:40px;width:200px;height:60px;margin:0"><label>비밀번호 <input value=hunter3></label></form>
    <form id=f3 style="position:absolute;left:400px;top:140px;width:200px;height:60px;margin:0"><input name=user_passwd value=hunter4></form>
    <form id=f4 style="position:absolute;left:400px;top:240px;width:200px;height:60px;margin:0"><input name=nickname value=krill></form>
    <iframe src="OTHER/pick-inner" style="position:absolute;left:40px;top:240px;width:300px;height:100px;border:0"></iframe>
    <button id=low style="position:absolute;left:40px;top:2000px;width:200px;height:60px;background:rgb(0,0,200);border:0">아래</button>`,
  '/tools': `<!doctype html><meta name=viewport content="width=device-width"><title>도구</title><body style="margin:0;height:2000px"><p>사과 배 사과</p><p>사과</p>
    <a id=l href="/?t=link" style="position:absolute;left:0;top:200px;width:200px;height:60px">링크</a>
    <div id=full style="width:100px;height:40px;background:#ccc">전체</div>
    <script>window.info=()=>JSON.stringify([innerWidth,innerHeight,devicePixelRatio,matchMedia('(prefers-color-scheme: dark)').matches,navigator.maxTouchPoints>0])</script>`,
  // 창을 띄우는 페이지. 아이콘과 넓은 표, 소리도 함께 둔다.
  '/ask': `<!doctype html><title>묻는 곳</title><link rel=icon href="/icon.svg"><body style="margin:0">
    <a id=link href="/?t=linked" style="position:absolute;left:0;top:0;width:200px;height:60px">링크</a>
    <div style="margin-top:80px;width:3000px;height:20px;background:#ccc"></div>
    <iframe src="OTHER/ask-inner"></iframe>
    <script>window.beep=()=>{const a=new AudioContext(),o=a.createOscillator();o.connect(a.destination);o.start();window.hush=()=>a.close()}</script>`,
  '/ask-inner': `<!doctype html><script>addEventListener('message',()=>parent.postMessage(confirm('안쪽'),'*'))</script>`,
  '/pick-inner': `<!doctype html><body style="margin:0"><button id=in style="position:absolute;left:20px;top:20px;width:120px;height:40px;background:rgb(0,160,0);border:0">안</button>`,
  // 폰에서 마칠 로그인. 글자, 비밀번호, 목록, 날짜, 확인 창, 팝업, 다른 출처의 목록을 모두 거친다.
  '/signin': `<!doctype html><meta name=viewport content="width=device-width"><title>로그인</title>
    <body style="margin:0;height:2400px"><style>.f{position:absolute;left:20px;width:300px;height:44px;box-sizing:border-box}</style>
    <input class=f style="top:20px" id=user aria-label=아이디><input class=f style="top:80px" id=pw type=password aria-label=암호>
    <select class=f style="top:140px" id=area aria-label=지역><option>서울<option>부산<option disabled>제주</select>
    <input class=f style="top:200px" id=day type=date aria-label=생일>
    <iframe class=f style="top:260px;border:0" src="OTHER/frame-select"></iframe>
    <button class=f style="top:320px" id=go onclick="if(confirm('로그인할까요?'))location='/login?as='+encodeURIComponent([user.value,pw.value.length,area.value,day.value].join('/'))">로그인</button>
    <button class=f style="top:380px" id=pop onclick="window.open('/?t=popup')">팝업</button>
    <input class=f style="top:440px" id=file type=file aria-label=파일>
    <script>addEventListener('change',e=>window.changed=(window.changed||'')+e.target.id+' ',true)</script>`,
  '/frame-select': `<!doctype html><body style="margin:0"><select id=inner style="width:300px;height:44px" onchange="parent.postMessage(this.value,'*')"><option>가<option>나</select>`,
  // 받은 입력을 모두 적는다.
  '/control': `<title>control</title><body><button id=b style="width:200px;height:60px">누르기</button>
    <div id=d draggable=false style="width:200px;height:60px;background:#ccc">끌기</div><input id=i aria-label=칸>
    <button id=a onclick="document.title='답 '+confirm('계속할까요?')">묻기</button>
    <button id=w onclick="window.open('/?t=popup')">팝업</button>
    <button id=g onclick="navigator.geolocation.getCurrentPosition(()=>0,(e)=>{document.title='위치 '+e.code})">위치</button>
    <script>window.log=[];for(const t of ['mousedown','mouseup','click','keydown','input','drop'])
      addEventListener(t,(e)=>log.push(t+(e.target.id?' '+e.target.id:'')),true)</script>`,
  '/form': `<!doctype html><title>가입</title><form onsubmit="event.preventDefault();
      const d=new FormData(this);out.textContent='저장했습니다 '+JSON.stringify([...d].map(([k,v])=>[k,v.name??v]))">
    <label>이름 <input name=name></label><label>암호 <input name=pw type=password></label>
    <label>소개 <textarea name=bio></textarea></label><label>날짜 <input name=day type=date></label>
    <label>요금 <select name=plan><option value=f>무료<option value=p>유료 요금</select></label>
    <label><input name=ok type=checkbox> 동의</label><label>사진 <input name=file type=file></label>
    <div id=rich contenteditable role=textbox aria-label=메모 style="border:1px solid">예전</div>
    <button>저장</button></form><p id=out></p>`,
  '/deep': `<!doctype html><title>깊은 곳</title><body style="height:3000px">
    <iframe title=같은 src="/inner?same" style="margin-top:40px;border:5px solid"></iframe>
    <iframe title=다른 src="OTHER/inner?other" style="border:7px solid;padding:3px"></iframe><x-box></x-box>
    <button style="position:absolute;top:2500px" onclick="document.title='먼 곳 누름'">먼 곳</button>
    <script>customElements.define('x-box',class extends HTMLElement{connectedCallback(){
      this.attachShadow({mode:'open'}).innerHTML='<button id=sh>그늘</button>'
      this.shadowRoot.querySelector('button').onclick=()=>document.title='그늘 누름'}})</script>`,
  '/inner': `<!doctype html><body style="height:1200px"><input aria-label=안칸><button style="margin-top:500px;display:block"
    onclick="this.textContent='안쪽 눌림 '+event.isTrusted">안쪽</button>`,
  '/tricky': `<!doctype html><title>까다로움</title><button style="position:absolute;top:10px;left:10px">덮임</button>
    <div id=cover style="position:absolute;top:0;left:0;width:200px;height:60px;background:#ccc">덮개</div>
    <div style="margin-top:100px"><button disabled>꺼짐</button><button>같은 이름</button><button>같은 이름</button>
    <button onclick="setTimeout(()=>document.body.insertAdjacentHTML('beforeend','<button>늦게 온 것</button>'),600)">불러오기</button>
    <button onclick="alert('정말?');document.title='답함'">알림</button>
    <button onclick="document.title=confirm('지울까요')?'지움':'안 지움'">확인</button>
    <button onclick="window.open('/form')">새 창</button><a href="/form">이동</a>
    <button onclick="this.remove()">사라짐</button><button onclick="print();document.title='인쇄 뒤'">인쇄</button>
    <button onclick="getSelection().selectAllChildren(document.body);document.title='복사 '+document.execCommand('copy')">복사</button>
    <label>파일 <input type=file></label><input aria-label=칸 oninput="document.title='칸 '+this.value" onkeydown="if(event.key==='Enter')document.title='엔터'">
    <div id=d draggable=true ondragstart="event.dataTransfer.setData('text','42')">끌 것</div>
    <div id=z role=region aria-label=놓을곳 style="height:60px;background:#eee" ondragover="event.preventDefault()"
      ondrop="event.preventDefault();this.textContent='놓음 '+event.dataTransfer.getData('text')"></div></div>`,
  // 열리자마자 경고 창을 띄우고, 스스로 인쇄하려는 새 창. 원래 함수가 남아 있는지 제목에 적는다.
  '/nag': `<!doctype html><title>잔소리</title><script>alert('로그인이 만료됐습니다');document.title='답한 뒤'</script><p>본문</p>`,
  '/receipt': `<!doctype html><script>document.title='인쇄 '+/native/.test(String(window.print))</script>`,
  '/windows': `<!doctype html><title>여는 곳</title><button onclick="window.open('/nag')">경고 새 창</button>
    <button onclick="window.open('/receipt')">영수증</button>
    <button onclick="const w=window.open('');document.title='빈 창 '+[w.print,w.document.execCommand].map(f=>/native/.test(String(f)))">빈 창</button>`,
  '/traps': `<!doctype html><title>함정</title><div style="position:relative;height:120px;width:300px">
    <iframe title=안 src="/trapped" style="width:300px;height:120px;border:0"></iframe>
    <div id=banner style="position:absolute;inset:0;background:#ccc" onclick="document.title='배너 눌림'">동의함</div></div>
    <div style="position:relative;height:120px;width:300px">
    <iframe title=밖 src="OTHER/trapped" style="width:300px;height:120px;border:0"></iframe>
    <div id=far style="position:absolute;inset:0;background:#ddd" onclick="document.title='배너 눌림'">동의함</div></div>
    <button id=del onclick="document.title='삭제됨'">삭제</button><button id=save disabled>꺼진 저장</button>
    <div id=plain>글자뿐</div>`,
  '/trapped': `<!doctype html><body style="margin:0"><button style="width:200px;height:80px">안쪽</button>`,
  '/pickers': `<!doctype html><title>고르개</title><select id=s aria-label=요금><option>무료<option>유료</select>
    <label>색 <input id=c type=color value="#112233"></label><input id=d type=date><input id=l list=dl>
    <datalist id=dl><option>가<option>나</datalist>
    <select id=m multiple size=2><option>하나<option>둘</select>
    <button id=p onclick="for(const i of [s,c,d]){try{i.showPicker()}catch(e){}}document.title='열려고 함'">열기</button>`,
  '/many': `<!doctype html><title>많음</title>${Array.from({ length: 1000 }, (_, i) => `<button>버튼 ${i}</button>`).join('')}`,
}

/** 브라우저 시험용 로컬 사이트. 외부 사이트에 기대지 않는다. */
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
    // 답하지 않는 서버.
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
      const sid = /(?:^|; )sid=([^;]*)/.exec(req.headers.cookie ?? '')?.[1] ?? '없음'
      const title = `document.title = '${sid} ' + (localStorage.token ?? '없음')`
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
    // 사용자 이름은 kim, 비밀번호는 열쇠다.
    if (u.pathname === '/secret') {
      if (req.headers.authorization !== `Basic ${Buffer.from('kim:열쇠').toString('base64')}`)
        res.writeHead(401, { 'www-authenticate': 'Basic realm="s", charset="UTF-8"' }).end('<title>막힘</title>')
      else res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<title>비밀</title>')
      return
    }
    if (u.pathname === '/ua') {
      const sent = JSON.stringify([req.headers['user-agent']])
      res
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end(`<title>누구</title><script>window.sent=${sent};window.seen=navigator.userAgent</script>`)
      return
    }
    if (u.pathname === '/redirect') {
      res.writeHead(302, { location: u.searchParams.get('to') ?? '/' }).end()
      return
    }
    if (u.pathname === '/file') {
      res
        .writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="note.txt"' })
        .end('내용')
      return
    }
    if (u.pathname === '/slow') {
      setTimeout(() => res.writeHead(200, { 'content-type': 'text/html' }).end('<title>slow</title>'), 1500)
      return
    }
    if (u.pathname === '/slow-file') {
      // 끝나지 않는 다운로드. 받는 쪽이 끊을 때까지 조금씩 보낸다.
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
