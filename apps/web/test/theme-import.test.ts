import { expect, test } from 'vitest'
import { DEFAULT_SETTINGS, SettingsPatch } from '@pitter/protocol'
import { readTheme } from '../src/settings/theme-import.js'
import { terminalPalette, renderTheme } from '../src/terminal/xterm-theme.js'
const file = (name: string, text: string) => ({ name, size: text.length, text: async () => text })
test('Ghostty에서 색상만 가져오고 명령과 범위를 벗어난 팔레트는 버린다', async () => {
  const theme = await readTheme(
    file(
      'sample.ghostty',
      'background = #000\nforeground = ffddcc\npalette = 15=#eeddcc\npalette = 16=#abcdef\nbold-color = #123456\ncommand = private',
    ),
  )
  expect(theme).toEqual({
    source: 'ghostty',
    name: 'sample',
    terminal: { foreground: '#ffddcc', background: '#000000', brightWhite: '#eeddcc', bold: '#123456' },
  })
  const id = crypto.randomUUID()
  expect(SettingsPatch.safeParse({ terminalCustomThemes: [{ id, ...theme }] }).success).toBe(true)
  expect(
    SettingsPatch.safeParse({
      terminalCustomThemes: [
        { id, ...theme },
        { id, ...theme },
      ],
    }).success,
  ).toBe(false)
  expect(await readTheme(file('saved.json', JSON.stringify(theme)))).toMatchObject({ terminal: theme.terminal })
})
test('Warp의 일반 색상과 밝은 색상을 구별하고 잘못된 파일과 별칭을 거절한다', async () => {
  const yaml =
    'name: Night\nbackground: "#101010"\nforeground: "#eee"\nterminal_colors:\n  normal: {red: "#e00"}\n  bright: {red: "#f11"}'
  expect(await readTheme(file('night.yaml', yaml))).toMatchObject({
    name: 'Night',
    source: 'warp',
    terminal: { red: '#ee0000', brightRed: '#ff1111' },
  })
  await expect(readTheme(file('bad.yaml', yaml + '\nx: &x test\ny: *x'))).rejects.toThrow()
  await expect(readTheme(file('bad.yaml', 'name: Empty'))).rejects.toThrow()
  await expect(readTheme({ ...file('oversize.yaml', yaml), size: 262145 })).rejects.toThrow()
})
test('색상과 불투명도는 해당 테마에만 적용하고 선택 색상을 유지한다', () => {
  const s = {
    ...DEFAULT_SETTINGS,
    terminalCursorOpacity: 50 as const,
    terminalBackgroundOpacity: 70 as const,
    terminalColorOverrides: { cursor: '#123456', background: '#222222' },
    terminalColorOverridesLight: { selectionForeground: '#ffffff' },
  }
  expect(renderTheme(document.body, terminalPalette(s, false))).toMatchObject({
    cursor: '#12345680',
    background: '#22222200',
  })
  expect(terminalPalette(s, true).colors).toEqual({ selectionForeground: '#ffffff' })
})
