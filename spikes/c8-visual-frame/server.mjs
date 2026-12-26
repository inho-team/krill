// Throwaway test: whether an isolated srcdoc frame comes up under krill screen's frame-src 'none', and whether the frame cannot navigate by itself.
// Run: node server.mjs [port]. The navigation target is another port of this server, so nothing really goes outside, and hits are counted.
import { createServer } from 'node:http'

const port = Number(process.argv[2] ?? 47990)
const csp = process.argv[3] !== 'nocsp'
const hits = []
const reports = []
createServer((q, r) => {
  hits.push(q.url)
  r.writeHead(200, { 'content-type': 'text/html' }).end('<h1>ESCAPED</h1>')
}).listen(port + 1, '0.0.0.0')

const page = (host) => {
  const out = `http://${host}:${port + 1}`
  const pong = `<script>addEventListener('message',function(e){parent.postMessage({id:e.data,pong:1},'*')})</script>`
  const frames = {
    plain: `<p>ok</p>${pong}`,
    location: `${pong}<script>setTimeout(function(){location.href='${out}/location'},300)</script>`,
    data: `${pong}<script>setTimeout(function(){location.href='data:text/html,<h1>ESCAPED</h1>'},300)</script>`,
    refresh: `${pong}<meta http-equiv="refresh" content="0;url=${out}/refresh">`,
    link: `${pong}<a id="a" href="${out}/link">x</a><script>setTimeout(function(){a.click()},300)</script>`,
  }
  return `<!doctype html><meta name="viewport" content="width=device-width">${
    csp ? `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">` : ''
  }<body><pre id="log">…</pre><script>
var frames=${JSON.stringify(frames).replaceAll('</', '<\\/')},alive={},els={}
addEventListener('message',function(e){for(var k in els)if(e.source===els[k].contentWindow&&e.data&&e.data.pong)alive[k]=true})
for(var k in frames){var f=document.createElement('iframe');f.setAttribute('sandbox','allow-scripts');f.srcdoc=frames[k];f.style.cssText='height:60px;width:90%';document.body.appendChild(f);els[k]=f}
setTimeout(function(){alive={};for(var k in els)els[k].contentWindow.postMessage(k,'*')},2500)
setTimeout(function(){var t=Object.keys(frames).map(function(k){return k+': '+(alive[k]?'alive':'GONE')}).join('\\n');log.textContent=t;
fetch('/report',{method:'POST',body:navigator.userAgent+'\\n'+t})},3500)
</script>`
}
createServer((q, r) => {
  if (q.url === '/report') {
    let b = ''
    q.on('data', (d) => (b += d)).on('end', () => {
      reports.push(b)
      console.log(`${b}\nrequests that went outside: ${JSON.stringify(hits.splice(0))}\n`)
      r.end('ok')
    })
    return
  }
  r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(q.headers.host.split(':')[0]))
}).listen(port, '0.0.0.0', () => console.log(`http://127.0.0.1:${port}`))
