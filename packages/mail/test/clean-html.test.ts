import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { cleanMail } from '../src/clean-html.js'
import { MailCleaner } from '../src/cleaner.js'

const html = (text: string, remoteImages = false, images = {}) =>
  cleanMail({ texts: [{ html: true, text }], images, remoteImages })

const T = 'https://t.example.com'
const hostile = [
  '<script>alert(1)</script>x',
  '<img src=x onerror=alert(1)>',
  '<img src="data:image/svg+xml,<svg onload=alert(1)>">',
  '<a href="java\tscript:alert(1)">a</a>',
  '<a href=" JaVaScRiPt:alert(1)">a</a>',
  '<a href="&#106;avascript:x">a</a>',
  '<a href="data:text/html,x">a</a>',
  '<a href="file:///etc/passwd">a</a>',
  `<form action=${T}><input><button>b</button></form>`,
  `<iframe src=${T}></iframe>`,
  '<iframe srcdoc="<script>x</script>"></iframe>',
  `<meta http-equiv=refresh content="0;url=${T}">`,
  `<base href=${T}>`,
  `<link rel=stylesheet href=${T}/a>`,
  `<style>@import "${T}"</style>`,
  `<div style="background:url(${T}/a);color:red">x</div>`,
  `<div style="background-color:url(${T})">x</div>`,
  `<div style="width:u\\72l(${T})">x</div>`,
  `<div style="color:red;font-family:x,url(${T})">x</div>`,
  '<div style="position:fixed;top:0">x</div>',
  '<svg><a xlink:href="javascript:x">y</a></svg>',
  '<math><mtext><style><img src=x onerror=alert(1)></style></math>',
  `<table background="${T}/a"><tr><td background="${T}/b">x</td></tr></table>`,
  `<img srcset="${T}/a 1x">`,
  `<video poster=${T}></video><audio src=${T}></audio><object data=${T}></object><embed src=${T}>`,
  `<a href="https://ok.example.com" ping="${T}" onclick=x()>ok</a>`,
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
]

describe('cleaning HTML', () => {
  test.each(hostile)('%s', (raw) => {
    for (const remote of [false, true])
      expect(html(raw, remote).html).not.toMatch(
        /\son\w+=|script|t\.example|<(style|iframe|form|input|button|svg|math|meta|base|link|video|audio|object|embed)|svg\+xml|url\(|position|file:/i,
      )
  })

  test('keeps the look of an ordinary message', () => {
    const raw =
      '<table width="600" bgcolor="#eeeeee"><tr><td style="padding:10px 5px;color:rgb(1, 2, 3)"><b>안녕</b></td></tr></table>'
    expect(html(raw).html).toBe(
      '<table width="600" bgcolor="#eeeeee"><tr><td style="padding:10px 5px;color:rgb(1, 2, 3)"><b>안녕</b></td></tr></table>',
    )
  })

  test('turns links into addresses that only the app opens', () => {
    const { html: out } = html('<a href="https://a.example.com/?q=1&amp;r=가" target="_self">go</a>')
    expect(out).toBe(
      `<a href="pitter-mail:${encodeURIComponent(encodeURI('https://a.example.com/?q=1&r=가'))}" target="_blank" rel="noopener noreferrer">go</a>`,
    )
    // A sender cannot write the app's own scheme.
    expect(html('<a href="pitter-mail:javascript%3Ax">go</a>').html).toBe('<a>go</a>')
  })

  test('leaves remote images out until asked, and then only over https', () => {
    const raw = '<img src="http://i.example.com/a.png"><img src="//i.example.com/b.png"><img src="cid:logo">'
    const images = { logo: 'data:image/png;base64,AA==' }
    expect(html(raw, false, images)).toEqual({
      html: '<img /><img /><img src="data:image/png;base64,AA==" />',
      blockedImages: 2,
    })
    expect(html(raw, true, images)).toEqual({
      html: '<img src="https://i.example.com/a.png" /><img src="https://i.example.com/b.png" /><img src="data:image/png;base64,AA==" />',
      blockedImages: 0,
    })
    expect(html('<img src="cid:__proto__"><img src="cid:%E0%A4%A">').html).toBe('<img /><img />')
  })

  test('shows plain text as it is and links its addresses', () => {
    const { html: out } = cleanMail({
      texts: [{ html: false, text: '<b>1 & 2</b>\nhttps://a.example.com/x?a=1&b=2.' }],
      images: {},
      remoteImages: false,
    })
    expect(out).toContain('&lt;b&gt;1 &amp; 2&lt;/b&gt;\n<a href="pitter-mail:')
    expect(out).toContain('>https://a.example.com/x?a=1&amp;b=2</a>.')
  })
})

describe('the cleaning thread', () => {
  const worker = fileURLToPath(new URL('../src/clean-worker.ts', import.meta.url))
  const execArgv = ['--import', 'tsx']
  const input = { texts: [{ html: true, text: '<script>x</script><b>a</b>' }], images: {}, remoteImages: false }

  test('cleans one message', async () => {
    expect(await new MailCleaner({ worker, execArgv }).clean(input)).toEqual({ html: '<b>a</b>', blockedImages: 0 })
  })

  test('is stopped when it takes too long or when the app closes', async () => {
    const slow = new MailCleaner({ worker, execArgv, timeoutMs: 1 })
    await expect(slow.clean(input)).rejects.toMatchObject({ failure: 'timeout' })
    const closing = new MailCleaner({ worker, execArgv })
    const run = closing.clean(input)
    closing.close()
    await expect(run).rejects.toMatchObject({ failure: 'timeout' })
  })
})
