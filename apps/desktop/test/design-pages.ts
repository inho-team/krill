// Pages for testing the UI check. bad has one planted problem per rule, and good has similar but correct things.

const page = (style: string, body: string) => `<!doctype html><html lang=ko><meta charset=utf-8><title>검사</title>
  <style>*{box-sizing:border-box}body{margin:0;padding:20px;font:16px/1.5 sans-serif;color:#222222;background:#ffffff}
  a,button,input{color:#222222}button{font:inherit;background:#eeeeee;border:1px solid #777777;padding:8px 16px}
  :focus-visible{outline:3px solid #0044cc}${style}</style>${body}`

const BAD = page(
  `.dim{color:#aaaaaa}
  .cut{width:120px;height:24px;overflow:hidden;white-space:nowrap}
  .dots{display:flex}.dots button{width:14px;height:14px;padding:0}
  .bare:focus-visible{outline:none}
  .narrow{width:90px;font-size:20px;margin:0}
  .odd{border-top:2px solid #ff00aa}
  .wide{width:3000px;height:10px}`,
  `<p class=dim>흐린 글</p>
  <div class=cut>상자보다 훨씬 긴 글이라 뒤가 잘려 보이지 않는다</div>
  <div class=dots><button aria-label=하나></button><button aria-label=둘></button></div>
  <button class=bare>표시 없음</button>
  <h2 class=narrow>프로젝트설정</h2>
  <div class=odd>낯선 색</div>
  <div class=wide></div>`,
)

const GOOD = page(
  `.over{background:rgba(0,0,0,.8);color:#ffffff;padding:4px}
  .off{color:#aaaaaa}
  .tail{width:120px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .scroll{width:200px;overflow-x:auto;white-space:nowrap}
  .clamp{width:160px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden}
  .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}
  .shut{height:0;overflow:hidden}.none{opacity:0}
  .apart{display:flex;gap:30px}.apart button{width:14px;height:14px;padding:0}
  .grow{display:flex;margin:30px 0}.grow button{width:14px;height:14px;padding:0;position:relative;margin:0 12px}
  .grow button::after{content:'';position:absolute;inset:-8px}
  .ring{border:1px solid #777777;padding:4px;width:200px}.ring:focus-within{border-color:#0044cc}.ring input{border:0;outline:0}
  .toggle input{position:absolute;opacity:0}.toggle span{display:inline-block;padding:8px;border:1px solid #777777}
  .toggle input:focus-visible+span{outline:3px solid #0044cc}
  .slow{outline:0;transition:background-color .2s}.slow:focus-visible{outline:0;background:#bbccff}
  .keep{width:90px;font-size:20px;margin:0;word-break:keep-all}
  .list{height:40px;overflow:auto}.list button{display:block;width:200px;height:40px}.after{width:14px;height:14px;padding:0;margin:14px 0}
  .behind{position:relative;width:200px;height:40px}.behind button{width:14px;height:14px;padding:0}.veil{position:absolute;inset:0;background:rgba(0,0,0,.5)}
  .stack{position:relative;height:40px}.stack>*{position:absolute;inset:0;margin:0;background:#ffffff}`,
  `<p class=over>어두운 바탕 위의 흰 글</p>
  <button class=off disabled>꺼진 단추</button>
  <div class=tail>말줄임표가 있는 아주 긴 글이라 뒤가 줄어든다</div>
  <div class=scroll>옆으로 밀어서 끝까지 읽을 수 있는 아주 긴 글이다 그래서 괜찮다</div>
  <div class=clamp>한 줄만 보이고 나머지는 말줄임표로 줄어드는 긴 글이다</div>
  <span class=sr style="color:#fefefe">화면을 읽는 프로그램에만 들리는 글</span>
  <div class=shut style="color:#fefefe">접힌 글</div><div class=none style="color:#fefefe">비치는 글</div>
  <p>문장 속의 <a href="#a">가</a><a href="#b">나</a> 링크</p>
  <div class=apart><button aria-label=하나></button><button aria-label=둘></button></div>
  <div class=grow><button aria-label=셋></button><button aria-label=넷></button></div>
  <input type=checkbox aria-label=그대로><input type=checkbox aria-label=그대로2>
  <div class=ring><input aria-label=감싼칸 value=적은값hunter2></div>
  <label class=toggle><input type=checkbox><span>그린 확인란</span></label>
  <button class=slow>천천히 바뀜</button>
  <h2 class=keep>프로젝트 설정</h2>
  <h2 class=keep style="width:auto">줄을<br>나눔</h2>
  <div class=list><button>첫 줄</button><button>가려진 줄</button></div><button class=after aria-label=아래></button>
  <div class=behind><button aria-label=막뒤></button><button aria-label=막뒤2></button><div class=veil></div></div>
  <div class=stack><p style="color:#fefefe">덮인 글</p><p>위의 글</p></div>`,
)

export const DESIGN_PAGES: Record<string, string> = {
  '/design-bad': BAD,
  '/design-good': GOOD,
  // Limits of measuring: frames, shadow DOM, frames of other sites, canvas, backgrounds that cannot be judged, and typed values.
  '/design-deep': page(
    `iframe{display:block;border:5px solid #777777}.pic{background-image:linear-gradient(#ffffff,#000000)}`,
    `<iframe id=same src="/design-inner"></iframe><x-card></x-card>
    <canvas width=20 height=20></canvas><p class=pic>그림 위의 글</p>
    <p style="color:oklch(0.8 0 0)">다른 색 표기</p>
    <p data-design-ignore="contrast nope" style="color:#cccccc">표시한 글</p>
    <input value=비밀hunter2 aria-label=칸><textarea aria-label=긴칸>긴비밀hunter3</textarea>
    <div contenteditable aria-label=메모>쓰던글hunter4</div><div tabindex=0>묶음 <textarea>안쪽hunter5</textarea></div>
    <iframe src="OTHER/design-inner"></iframe>
    <script>customElements.define('x-card',class extends HTMLElement{connectedCallback(){
      this.attachShadow({mode:'open'}).innerHTML='<style>p{color:#bbbbbb}</style><p class=in>그늘 글</p>'}})</script>`,
  ),
  '/design-inner': page('', `<p class=in style="color:#aaaaaa">틀 글</p><button>틀 단추</button>`),
  // Pages that react to Tab. The editor writes Tab as text, and the second button goes elsewhere.
  '/design-editor': page(
    '',
    `<button>처음</button><textarea id=t onkeydown="if(event.key==='Tab'){event.preventDefault();this.value+='TAB'}">글</textarea>
    <button>끝</button><div style="height:3000px"></div><button>먼 곳</button>`,
  ),
  '/design-leave': page('', `<button>하나</button><button onfocus="location='/design-inner'">둘</button>`),
  '/design-hash': page('', `<button>하나</button><button onfocus="history.pushState(0,'','?moved')">둘</button>`),
  // Text behind a veil covering the screen is not part of the screen in use.
  '/design-veil': page(
    '.faint { color: #aaa } .veil { position: fixed; inset: 0; background: rgba(0,0,0,.5) } .box { margin: 100px; background: #fff } .note { position: relative } .haze { position: absolute; inset: 0; background: rgba(0,0,0,.5) }',
    '<p class="faint">막 뒤의 글</p><div class="veil"><div class="box"><p class="faint">창의 글</p><div class="note"><p>일부만 덮인 글</p><div class="haze"></div></div></div></div>',
  ),
  // The second button exists only while focus is in this row.
  '/design-brief': page(
    '',
    `<div id=row><button>줄</button></div><button>끝</button><script>
    row.addEventListener('focusin', () => row.children[1] || row.append(Object.assign(document.createElement('button'), { textContent: '잠깐' })))
    row.addEventListener('focusout', (e) => row.contains(e.relatedTarget) || row.children[1]?.remove())</script>`,
  ),
  '/design-stops': page('', Array.from({ length: 60 }, (_, i) => `<button>단추 ${i}</button>`).join('')),
  '/design-many': page('', Array.from({ length: 5100 }, (_, i) => `<i>${i}</i> `).join('')),
}
