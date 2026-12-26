// Makes the PWA icons from pitter-mark.svg. The resulting PNGs are committed to public/.
// Run: pnpm exec tsx scripts/make-icons.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const pub = join(import.meta.dirname, '..', 'public')
const svg = readFileSync(join(pub, 'pitter-mark.svg'), 'utf8')
// The background is the same brand navy as pitter-mark.svg.
const BG = '#111827'

// [file, size, ratio of the mark box width]. pitter-mark.svg is a tall 384×512 mark, so a width of 0.45 gives a height of 60%.
// For maskable, the largest radius at this height (37.5%) fits inside the safe area (the central 80% circle).
const icons: [string, number, number][] = [
  ['icon-192.png', 192, 0.45],
  ['icon-512.png', 512, 0.45],
  ['icon-maskable-512.png', 512, 0.45],
  ['apple-touch-icon.png', 180, 0.45],
]

const browser = await chromium.launch()
for (const [file, size, ratio] of icons) {
  const page = await browser.newPage({ viewport: { width: size, height: size } })
  await page.setContent(
    `<body style="margin:0;width:${size}px;height:${size}px;background:${BG};display:flex;align-items:center;justify-content:center">
       <div style="width:${Math.round(size * ratio)}px">${svg.replace('<svg ', '<svg style="width:100%;height:auto;display:block" ')}</div>
     </body>`,
  )
  await page.screenshot({ path: join(pub, file), omitBackground: false })
  await page.close()
}
await browser.close()
