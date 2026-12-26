import { expect, test, type Page } from '@playwright/test'
import { MAIL_SANDBOX, mailDocument } from '../src/mail/document.js'

// The server cleans every message. This checks the second layer alone: the frame gets hostile HTML that nobody cleaned.
const HOSTILE = `
<script>parent.postMessage('ran','*');top.document.title='ran'</script>
<img src="x" onerror="parent.postMessage('ran','*')">
<svg onload="parent.postMessage('ran','*')"></svg>
<img src="https://track.example/pixel.gif"><img src="http://track.example/plain.gif">
<link rel="stylesheet" href="https://track.example/a.css"><style>@import "https://track.example/b.css";
@font-face{font-family:f;src:url(https://track.example/f.woff)} p{font-family:f;background:url(https://track.example/bg.png)}</style>
<iframe src="https://track.example/frame"></iframe><object data="https://track.example/o"></object>
<video src="https://track.example/v.mp4" autoplay></video>
<form action="https://track.example/form"><button>send</button></form>
<a id="js" href="javascript:parent.postMessage('ran','*')">js</a>
<p>end of the message</p>`

async function open(page: Page, images: boolean) {
  const asked: string[] = []
  await page.context().route(/track\.example/, (route) => {
    asked.push(`${route.request().resourceType()} ${route.request().url()}`)
    return route.abort()
  })
  await page.goto('/?mock=1&lang=en')
  await page.evaluate(
    ({ doc, sandbox }) => {
      Object.assign(window, { heard: [] })
      window.addEventListener('message', (e) => (window as unknown as { heard: unknown[] }).heard.push(e.data))
      const f = document.createElement('iframe')
      f.id = 'mail'
      f.setAttribute('sandbox', sandbox)
      f.srcdoc = doc
      f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:9999'
      document.body.append(f)
    },
    { doc: mailDocument(HOSTILE, images), sandbox: MAIL_SANDBOX },
  )
  const frame = page.frameLocator('#mail')
  await expect(frame.getByText('end of the message')).toBeVisible()
  await frame.getByText('js', { exact: true }).click()
  await frame.getByRole('button', { name: 'send' }).click()
  await page.waitForTimeout(500)
  const heard = await page.evaluate(() => (window as unknown as { heard: unknown[] }).heard)
  return { asked, heard, title: await page.title() }
}

test('hostile mail runs nothing and asks for nothing', async ({ page }) => {
  const { asked, heard, title } = await open(page, false)
  expect(asked).toEqual([])
  expect(heard).not.toContain('ran')
  expect(title).not.toBe('ran')
})

test('after showing images, only images are asked for, over https', async ({ page }) => {
  const { asked, heard } = await open(page, true)
  expect(asked).toContain('image https://track.example/pixel.gif')
  expect(asked.filter((a) => !a.startsWith('image https://'))).toEqual([])
  expect(heard).not.toContain('ran')
})
