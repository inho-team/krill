import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { contrastOf, DEFAULT_SETTINGS, SKINS } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { firstSettings, rememberLook } from '../src/settings/look.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { SkinPicker } from '../src/settings/SkinPicker.js'
import { skinsCss, skinTokens } from '../src/theme/skin-tokens.js'
import { fakeClient } from './fake-client.js'

const web = join(import.meta.dirname, '..')
const tokens = readFileSync(join(web, 'src/theme/tokens.css'), 'utf8')
const THEMES = ['dark', 'light'] as const
/** 모든 스킨에서 같은 색. tokens.css의 첫 두 묶음에서 읽는다. */
const fixed = (theme: 'dark' | 'light') => {
  const block = tokens.slice(tokens.indexOf(theme === 'dark' ? ':root,' : ':root.light,')).split('}')[0]!
  return Object.fromEntries([...block.matchAll(/(--[\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1]!, m[2]!]))
}

beforeEach(() => localStorage.clear())
afterEach(cleanup)

test('skins.css는 스킨 표에서 만든 그대로다', () => {
  expect(readFileSync(join(web, 'src/theme/skins.css'), 'utf8')).toBe(skinsCss())
})

test('스킨 6개의 두 테마에서 글자는 4.5:1, 상태 점은 3:1을 넘는다', () => {
  const short: string[] = []
  const check = (where: string, colors: Record<string, string>, inks: string[], grounds: string[], least: number) => {
    for (const ink of inks)
      for (const ground of grounds) {
        const got = contrastOf(colors[ink]!, colors[ground]!)
        if (!(got >= least)) short.push(`${where} ${ink} on ${ground}: ${got.toFixed(2)}`)
      }
  }
  for (const skin of SKINS)
    for (const theme of THEMES) {
      const colors: Record<string, string> = { ...fixed(theme), ...skinTokens(skin, theme), '--need': '#f2685e' }
      const at = (inks: string[], grounds: string[], least = 4.5) =>
        check(`${skin} ${theme}`, colors, inks, grounds, least)
      const grounds = ['--deep', '--bg', '--panel', '--surface', '--menu']
      at(['--text', '--text2', '--text3', '--text4', '--muted', '--skin-accent'], [...grounds, '--active', '--hover'])
      at(['--text'], ['--pick'])
      at(['--text', '--text2', '--muted'], ['--deep-raised', '--deep-active', '--taggray'])
      at(['--muted2', '--muted3'], ['--deep', '--bg', '--panel', '--surface'])
      at(
        ['--redtext', '--green', '--blue', '--purple', '--hash', '--ref', '--engc'],
        ['--deep', '--bg', '--panel', '--surface'],
      )
      at(['--skin-accent-on'], ['--skin-accent-fill'])
      at(['--brand-on'], ['--brand-bar', '--brand-selected'])
      at(['--brand-ink', '--brand-muted'], ['--brand-side'])
      if (theme === 'dark') at(['--need', '--hash'], [...grounds, '--active'], 3)
    }
  expect(short).toEqual([])
})

test('마지막으로 본 스킨과 테마로 켜고 깨진 값이면 기본값으로 켠다', () => {
  expect(firstSettings()).toEqual(DEFAULT_SETTINGS)
  rememberLook({ ...DEFAULT_SETTINGS, skin: 'blue', theme: 'light', terminalSize: 20 })
  expect(firstSettings()).toEqual({ ...DEFAULT_SETTINGS, skin: 'blue', theme: 'light' })
  localStorage.setItem('pitter.look', '{')
  expect(firstSettings()).toEqual(DEFAULT_SETTINGS)
})

test('index.html의 첫 스크립트가 화면을 그리기 전에 남긴 색을 건다', () => {
  const html = readFileSync(join(web, 'index.html'), 'utf8')
  const script = new DOMParser().parseFromString(html, 'text/html').querySelector('script:not([src])')!
  const run = new Function('document', 'matchMedia', script.textContent!)
  const page = () => {
    const doc = document.implementation.createHTMLDocument()
    doc.head.innerHTML = '<meta name="theme-color" content="#111827">'
    return doc
  }
  rememberLook({ ...DEFAULT_SETTINGS, skin: 'purple', theme: 'system' })
  const doc = page()
  run(doc, () => ({ matches: true }))
  expect(doc.documentElement.dataset.skin).toBe('purple')
  expect(doc.documentElement.classList.contains('light')).toBe(true)
  expect(doc.querySelector('meta')!.content).toBe(skinTokens('purple', 'light')['--bg'])
  localStorage.clear()
  const first = page()
  run(first, () => ({ matches: true }))
  expect(first.documentElement.classList.contains('light')).toBe(false)
  expect(first.querySelector('meta')!.content).toBe('#111827')
})

test('설정에서 스킨 6개를 보고 고르면 화면과 저장된 값이 바뀐다', async () => {
  const fake = fakeClient({})
  render(
    <I18nProvider lang="ko">
      <SettingsProvider client={fake.client} hosts={[]} notify={() => undefined}>
        <SkinPicker />
      </SettingsProvider>
    </I18nProvider>,
  )
  await act(() => new Promise((r) => setTimeout(r, 0)))
  const names = screen.getAllByRole('button').map((b) => b.textContent)
  expect(names).toEqual(['주황', '남색', '보라색', '흰색', '검정색', '파랑색'])
  expect(screen.getByRole('button', { name: '주황' }).getAttribute('aria-pressed')).toBe('true')
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: '파랑색' })))
  expect(document.documentElement.dataset.skin).toBe('blue')
  expect((await fake.client.settings.get()).skin).toBe('blue')
  expect(firstSettings().skin).toBe('blue')
})

test('스킨은 탐색 색과 강조색만 바꾸고 테마는 본문 색과 강조색만 바꾼다', () => {
  const pick = (id: (typeof SKINS)[number], theme: (typeof THEMES)[number], keep: RegExp) =>
    Object.fromEntries(Object.entries(skinTokens(id, theme)).filter(([k]) => keep.test(k)))
  for (const id of SKINS) {
    expect(pick(id, 'light', /^--brand-/)).toEqual(pick(id, 'dark', /^--brand-/))
    for (const theme of THEMES) {
      const content = /^--(?!brand-|skin-accent)/
      expect(pick(id, theme, content)).toEqual(pick('pitter', theme, content))
      const own = id === 'purple' || id === 'blue'
      const same =
        JSON.stringify(pick(id, theme, /^--skin-accent/)) === JSON.stringify(pick('pitter', theme, /^--skin-accent/))
      expect([id, theme, same]).toEqual([id, theme, !own])
    }
  }
})
