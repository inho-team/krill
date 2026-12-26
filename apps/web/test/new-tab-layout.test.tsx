import { expect, test, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { DEFAULT_SETTINGS, SettingsPatch, mergeSettings } from '@pitter/protocol'
import { I18nProvider } from '../src/i18n/index.js'
import { MenuEditor, visibleMenu } from '../src/settings/MenuEditor.js'

test('the menu removes duplicates from the saved order, puts new items after their default predecessor and keeps the terminal', () => {
  const layout = { order: ['browser', 'logs', 'terminal', 'logs'], hidden: ['terminal', 'screens'] }
  expect(visibleMenu(layout)).toEqual(['browser', 'mobile-emulator', 'scenes', 'logs', 'terminal'])
  expect(visibleMenu(layout, true)).toEqual(['browser', 'logs', 'terminal'])
  expect(mergeSettings(DEFAULT_SETTINGS, { newTabMenuLayout: layout }).newTabMenuLayout).toEqual(layout)
  expect(SettingsPatch.safeParse({ newTabMenuLayout: { order: Array(129).fill('logs'), hidden: [] } }).success).toBe(
    false,
  )
  expect(mergeSettings(DEFAULT_SETTINGS, { newTabMenuLayout: { order: null } }).newTabMenuLayout).toEqual(
    DEFAULT_SETTINGS.newTabMenuLayout,
  )
})
test('keeps the position and hidden state of items missing in the current environment', () => {
  const layout = { order: ['terminal', 'plugin-file:chart', 'browser', 'logs'], hidden: ['plugin-file:chart'] }
  const save = vi.fn()
  render(
    <I18nProvider lang="en">
      <MenuEditor floating layout={layout} save={save} />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Move Browser up' }))
  expect(save).toHaveBeenCalledWith({
    order: ['browser', 'terminal', 'plugin-file:chart', 'logs'],
    hidden: ['plugin-file:chart'],
  })
})
