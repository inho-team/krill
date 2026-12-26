// Starts the server with a temporary folder and a temporary DB, adds sources on the built screen and asks real Claude once.
// Run: after pnpm --filter @pitter/web build, npx tsx spikes/knowledge-k1/screen.mts <capture folder>
// If more file paths follow, it does not call Claude, adds those files and looks only at the original screen.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startPitterServer } from '../../packages/server/src/index.js'
import { fakeOrca } from '../../packages/server/test/fake-orca.js'

const at = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url))
const { chromium } = createRequire(at('apps/web/package.json'))('@playwright/test') as typeof import('@playwright/test')
const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'pitter-k1-shots-'))
const base = mkdtempSync(join(tmpdir(), 'pitter-k1-screen-'))
const server = await startPitterServer({
  dataDir: join(base, 'data'),
  sessionToken: 'spike',
  port: 0,
  externalPort: 0,
  cloudflarePort: 0,
  cliPort: 0,
  tailscale: null,
  orca: fakeOrca().deps,
  webRoot: at('apps/web/dist'),
  log: (line) => line.includes('knowledge') && console.log(line),
  knowledge: {
    dir: join(base, 'Knowledge'),
    reader: at('packages/server/src/knowledge/reader/main.ts'),
    indexWorker: at('packages/server/src/knowledge/index-worker.ts'),
    execArgv: ['--import', 'tsx'],
  },
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' })
  page.on('pageerror', (e) => console.log('page error:', e.message))
  await page.addInitScript(() => {
    Object.assign(window, { pitter: { sessionToken: 'spike', appVersion: '0.0.0-spike', platform: 'darwin' } })
  })
  await page.goto(server.url)
  await page.getByRole('button', { name: '지식', exact: true }).click()
  const main = page.getByRole('dialog', { name: '지식', exact: true })
  await main.getByRole('button', { name: '새 주제' }).click()
  await page.getByRole('textbox', { name: '이름' }).fill('시험 자료')
  await page.getByRole('button', { name: '만들기' }).click()

  const note = join(base, '사내 도서관 안내.md')
  writeFileSync(
    note,
    [
      '# 도서관 안내',
      '',
      '책은 한 번에 **다섯 권**까지, 14일 동안 빌린다.',
      '',
      '| 요일 | 여는 시각 |',
      '| --- | --- |',
      '| 평일 | 09:00–20:00 |',
      '| 토요일 | 10:00–15:00 |',
      '',
      '늦게 돌려주면 늦은 날만큼 새로 빌릴 수 없다.',
    ].join('\n'),
  )
  await main.getByRole('button', { name: '자료 넣기' }).click()
  const choosing = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '파일 고르기' }).click()
  await (await choosing).setFiles(note)
  await main.locator('[data-source][data-status="ready"]').waitFor({ timeout: 20_000 })
  await main.getByRole('button', { name: '자료 넣기' }).click()
  await page.getByRole('textbox', { name: '붙여 넣기' }).fill('주차장\n\n주차장은 두 시간까지 무료이고 그 뒤에는 30분마다 천 원이다.')
  await page.getByRole('button', { name: '글 넣기' }).click()
  await main.locator('[data-source][data-status="ready"]').nth(1).waitFor({ timeout: 20_000 })

  await main.getByRole('searchbox').fill('토요일')
  await page.keyboard.press('Enter')
  await main.locator('[data-hit]').first().waitFor()
  console.log('search:', await main.locator('[data-hit]').allInnerTexts())
  await main.getByRole('button', { name: '목록으로' }).click()

  if (process.argv.length > 3) await look(process.argv.slice(3))
  else await ask()

  async function look(files: string[]) {
    for (const [i, file] of files.entries()) {
      await main.getByRole('button', { name: '자료 넣기' }).click()
      const picking = page.waitForEvent('filechooser')
      await page.getByRole('button', { name: '파일 고르기' }).click()
      await (await picking).setFiles(file)
      const row = main.locator('[data-source]').filter({ hasText: basename(file) })
      await row.and(page.locator(':not([data-status="reading"])')).waitFor({ timeout: 60_000 })
      console.log(await row.innerText())
      await row.click()
      await page.waitForTimeout(1_000)
      console.log('original:', (await main.locator('.kn-source').innerText()).slice(0, 400))
      await page.screenshot({ path: join(shots, `real-file-${i + 1}.png`) })
    }
  }

  async function ask() {
  await main.getByRole('textbox', { name: '묻기' }).fill('책은 몇 권까지 며칠 동안 빌릴 수 있고, 늦게 돌려주면 어떻게 돼?')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '확인하고 묻기' }).click()
  await main.locator('[data-answer][data-status="running"]').waitFor()
  await main.locator('[data-answer]:not([data-status="running"])').waitFor({ timeout: 180_000 })
  console.log('answer:', await main.locator('[data-answer]').innerText())
  const cites = main.locator('.kn-cite')
  for (let i = 0; i < (await cites.count()); i++) {
    await cites.nth(i).click()
    await main.locator('.kn-source mark').first().waitFor()
    const marked = (await main.locator('.kn-source mark').allInnerTexts()).join('')
    console.log(`${await cites.nth(i).getAttribute('aria-label')} → highlighted text: ${marked}`)
  }
  await page.screenshot({ path: join(shots, 'real-answer.png') })
  // The record remains after opening again.
  await page.reload()
  await page.getByRole('button', { name: '지식', exact: true }).click()
  await main.locator('[data-answer][data-status="done"]').waitFor()
  console.log('the answer is still there after opening again')
  }
} finally {
  await browser.close()
  await server.close()
}
