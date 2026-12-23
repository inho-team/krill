// PWA 아이콘을 pitter-mark.svg로 만든다. 결과 PNG는 public/에 커밋한다.
// 실행: pnpm exec tsx scripts/make-icons.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const pub = join(import.meta.dirname, '..', 'public')
const svg = readFileSync(join(pub, 'pitter-mark.svg'), 'utf8')
const BG = '#0E0F12'

// [파일, 크기, 표식 너비 비율]. maskable은 안전 영역(가운데 80%) 안에 들도록 더 작게 둔다.
const icons: [string, number, number][] = [
  ['icon-192.png', 192, 0.72],
  ['icon-512.png', 512, 0.72],
  ['icon-maskable-512.png', 512, 0.56],
  ['apple-touch-icon.png', 180, 0.68],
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
