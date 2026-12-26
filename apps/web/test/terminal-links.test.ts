import { afterEach, expect, test, vi } from 'vitest'
import { openBrowserUrl, terminalClick } from '../src/terminal/terminal-links.js'

afterEach(() => vi.restoreAllMocks())

test.each(['MacIntel', 'Win32', 'Linux x86_64'])('opens only web addresses on a modifier click on %s', (platform) => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const modifier = platform === 'MacIntel' ? { metaKey: true } : { ctrlKey: true }
  const url = 'https://example.org/docs?q=1'
  const click = (props: MouseEventInit, href = url) => {
    if (terminalClick(new MouseEvent('click', props), 'actions', true) === 'open') openBrowserUrl(href)
  }
  click({})
  click({ ...modifier, button: 2 })
  click({ ...modifier, altKey: true })
  click(platform === 'MacIntel' ? { ctrlKey: true } : { metaKey: true })
  for (const value of ['file:///a', 'javascript:void(0)', 'https://', 'https://name:pass@example.org'])
    click(modifier, value)
  expect(open).not.toHaveBeenCalled()
  click(modifier)
  expect(open).toHaveBeenCalledExactlyOnceWith(url, '_blank', 'noopener,noreferrer')
})

test('distinguishes the plain click setting, the middle button and the selection modifier', () => {
  for (const action of ['actions', 'open', 'none'] as const)
    expect(terminalClick(new MouseEvent('mouseup'), action, false)).toBe(action)
  for (const init of [{ shiftKey: true }, { altKey: true }, { button: 2 }])
    expect(terminalClick(new MouseEvent('mouseup', init), 'open', true)).toBe('none')
  const middle = new MouseEvent('mouseup', { button: 1 })
  expect(terminalClick(middle, 'actions', true)).toBe('open')
  expect(terminalClick(middle, 'actions', false)).toBe('none')
})
