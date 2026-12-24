import { afterEach, expect, test, vi } from 'vitest'
import { openTerminalLink } from '../src/terminal/terminal-links.js'

afterEach(() => vi.restoreAllMocks())

test.each(['MacIntel', 'Win32', 'Linux x86_64'])('%s에서 보조키를 누르고 클릭할 때 웹 주소만 연다', (platform) => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const modifier = platform === 'MacIntel' ? { metaKey: true } : { ctrlKey: true }
  const url = 'https://example.org/docs?q=1'
  const click = (props: MouseEventInit, href = url) => openTerminalLink(new MouseEvent('click', props), href)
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
