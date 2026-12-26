// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { LinkMenu } from '../src/agent/LinkMenu.js'
import { LinkTabs } from '../src/browser/link-context.js'

test('the link menu adds an open-in-tab item for web addresses only with an in-app browser', () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  // jsdom has no popover.
  HTMLElement.prototype.showPopover = () => {}
  HTMLElement.prototype.hidePopover = () => {}
  const box = document.body.appendChild(document.createElement('div'))
  const root = createRoot(box)
  const run = vi.fn()
  const close = vi.fn()
  const show = (target: string | { path: string }, tabs: { label: string; run: (url: string) => void }[]) =>
    act(() =>
      root.render(
        <LinkTabs.Provider value={tabs}>
          <LinkMenu action={{ target, anchor: box }} open={() => {}} close={close} failed={() => {}} />
        </LinkTabs.Provider>,
      ),
    )
  const rows = () => [...box.querySelectorAll<HTMLButtonElement>('.link-action-row')]
  show('https://example.com/', [])
  expect(rows()).toHaveLength(0)
  show({ path: 'README.md' }, [{ label: '새 탭', run }])
  expect(rows()).toHaveLength(0)
  show('https://example.com/', [{ label: '새 탭', run }])
  act(() => rows()[0]!.click())
  expect(run).toHaveBeenCalledWith('https://example.com/')
  expect(close).toHaveBeenCalled()
  act(() => root.unmount())
})
