// PWA 아이콘을 pitter-mark.svg로 만든다. 결과 PNG는 public/에 커밋한다.
// 실행: pnpm exec tsx scripts/make-icons.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const pub = join(import.meta.dirname, '..', 'public')
const svg = readFileSync(join(pub, 'pitter-mark.svg'), 'utf8')
// 바탕은 pitter-mark.svg와 같은 브랜드 남색이다.
const BG = '#111827'

// [파일, 크기, 표식 상자 너비 비율]. pitter-mark.svg는 384×512 세로 마크라 너비 0.45가 높이 60%다.
// maskable은 이 높이의 최대 반지름(37.5%)이 안전 영역(가운데 80% 원) 안에 들어간다.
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
