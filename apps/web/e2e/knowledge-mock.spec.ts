import { expect, test, type Page } from '@playwright/test'

// 가짜 API로 지식 창을 확인한다(묻기, 원문 자리, 좁은 창, 키보드).
const open = async (page: Page, lang = 'ko') => {
  await page.goto(`/?mock=1&lang=${lang}`)
  await page.getByRole('button', { name: lang === 'ko' ? '지식' : 'Knowledge', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: lang === 'ko' ? '지식' : 'Knowledge', exact: true })
  await expect(dialog.locator('[data-answer]')).toBeVisible()
  return dialog
}

test('키보드만으로 묻고, 답의 번호로 원문을 열고, 돌아온다', async ({ page, browserName }) => {
  // WebKit은 기본 설정에서 Tab이 단추를 건너뛴다. Option을 함께 누르면 모두 지난다.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '지식', exact: true }).focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: '지식', exact: true })
  const field = dialog.getByRole('textbox', { name: '묻기' })
  await expect(field).toBeVisible()
  for (let i = 0; i < 40 && !(await field.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press(tab)
  await expect(field).toBeFocused()
  await page.keyboard.type('금요일은?')
  await page.keyboard.press('Enter')
  const tell = page.getByRole('dialog', { name: 'Claude로 보내는 내용' })
  await expect(tell.getByRole('button', { name: '취소' })).toBeFocused()
  await page.keyboard.press(tab)
  await page.keyboard.press('Enter')
  await expect(tell).toBeHidden()
  await expect(field).toBeFocused()
  const answer = dialog.locator('[data-answer]').last()
  await expect(answer).toContainText('자료에는 이렇게 적혀 있어요', { timeout: 10_000 })
  const cite = answer.getByRole('button', { name: /^근거 1/ })
  await cite.focus()
  await page.keyboard.press('Enter')
  const source = dialog.getByRole('region', { name: '원문', exact: true })
  await expect(source.locator('mark')).toHaveText('금요일에는 급한 장애가 아니면 배포하지 않는다.')
  await expect(source.locator('mark')).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(source).toBeHidden()
  await expect(cite).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('button', { name: '지식', exact: true })).toBeFocused()
})

for (const light of [false, true])
  test(`폭 1440, 820, 390에서 넘치지 않는다(${light ? '밝은' : '어두운'} 화면)`, async ({ page }) => {
    const dialog = await open(page, light ? 'en' : 'ko')
    await page.evaluate((on) => document.documentElement.classList.toggle('light', on), light)
    const [list, talk, source] = ['.kn-list', '.kn-talk', '.kn-source'].map((c) => dialog.locator(c))
    /** 보이는 요소가 창의 오른쪽을 넘지 않는다. */
    const fits = async () =>
      expect(
        await dialog.evaluate((root) => {
          const edge = root.getBoundingClientRect().right
          return [...root.querySelectorAll('*')]
            .filter((el) => el.checkVisibility() && !el.closest('[data-scroll-x], pre'))
            .filter((el) => el.getBoundingClientRect().right > edge + 0.5)
            .map((el) => `${el.tagName}.${el.className}`)
        }),
      ).toEqual([])
    await expect(list!).toBeVisible()
    await expect(talk!).toBeVisible()
    await fits()
    await talk!.locator('.kn-cite').first().click()
    await expect(talk!).toBeVisible()
    await expect(source!.locator('mark')).toBeInViewport()
    await fits()
    await page.setViewportSize({ width: 820, height: 900 })
    await expect(list!).toBeVisible()
    await expect(talk!).toBeHidden()
    await expect(source!).toBeVisible()
    await fits()
    // 앱이 폰 배치로 바뀌는 폭에서도 창이 닫히지 않는다.
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(list!).toBeHidden()
    await expect(source!).toBeVisible()
    await fits()
    await page.keyboard.press('Escape')
    await expect(list!).toBeVisible()
    await expect(talk!).toBeHidden()
    await fits()
    await dialog.locator('.kn-to-talk').click()
    await expect(talk!).toBeVisible()
    await expect(list!).toBeHidden()
    await fits()
  })

test('자료의 HTML은 실행되지 않고 밖의 그림을 부르지 않는다', async ({ page }) => {
  const outside: string[] = []
  page.on('request', (r) => {
    if (new URL(r.url()).hostname === 'example.com') outside.push(r.url())
  })
  const dialog = await open(page)
  await dialog.locator('[data-source]').first().click()
  const text = dialog.locator('.kn-text')
  await expect(text).toContainText('<script>window.__kn = 1</script>')
  await expect(text.locator('img, script')).toHaveCount(0)
  await expect(dialog.locator('.kn-sentence img')).toHaveCount(0)
  expect(await page.evaluate(() => (window as { __kn?: number }).__kn)).toBeUndefined()
  expect(outside).toEqual([])
})

test('찾기, 자료 넣기, 업무 주제의 AI 켜기', async ({ page }) => {
  const dialog = await open(page)
  await dialog.getByRole('searchbox').fill('기본 10')
  await page.keyboard.press('Enter')
  await dialog.locator('[data-hit]').click()
  await expect(dialog.locator('.kn-source mark')).toHaveText('기본 10')
  await expect(dialog.locator('.kn-source-head')).toContainText('4쪽')
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: '목록으로' }).click()

  await dialog.getByRole('button', { name: '자료 넣기' }).click()
  await page.getByRole('textbox', { name: '웹 주소' }).fill('http://localhost:3000/')
  await page.getByRole('button', { name: '주소 넣기' }).click()
  const added = dialog.locator('[data-source]').last()
  await expect(added).toContainText('이 컴퓨터나 내부망의 주소', { timeout: 10_000 })
  await dialog.getByRole('button', { name: '자료 넣기' }).click()
  const choosing = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '파일 고르기' }).click()
  await (await choosing).setFiles({ name: '메모.md', mimeType: 'text/markdown', buffer: Buffer.from('# 메모') })
  await expect(added).toContainText('메모.md')
  await expect(added).toContainText('읽을 수 있음', { timeout: 10_000 })

  await dialog.getByRole('button', { name: /결제 업무/ }).click()
  await expect(dialog.locator('.kn-ai')).toHaveText('AI에 보내지 않음')
  await dialog.getByRole('textbox', { name: '묻기' }).fill('환불은?')
  await expect(dialog.getByRole('button', { name: '묻기', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '주제 설정' }).click()
  await page.getByRole('checkbox', { name: /이 주제의 자료를 AI에/ }).check()
  await expect(page.getByRole('button', { name: '저장' })).toBeDisabled()
  await page.getByRole('checkbox', { name: /회사 규정/ }).check()
  await page.getByRole('button', { name: '저장' }).click()
  await expect(dialog.locator('.kn-ai')).toHaveText('AI에 보냄')
  await expect(dialog.getByRole('button', { name: '묻기', exact: true })).toBeEnabled()
})
