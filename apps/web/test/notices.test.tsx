// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { Notices } from '../src/chrome/Notices.js'
import { I18nProvider } from '../src/i18n/index.js'

afterEach(cleanup)

test('separates kinds and turns an orca connection error into the UI language', () => {
  const onDismiss = vi.fn()
  render(
    <I18nProvider lang="ko">
      <Notices
        onDismiss={onDismiss}
        notices={[
          { id: '1', message: "This Mac's Codex: weekly limit 92%", tone: 'warn' },
          { id: '2', message: 'Could not connect to the remote Orca runtime.', tone: 'error' },
          { id: '3', message: 'unknown raw error' },
        ]}
      />
    </I18nProvider>,
  )
  expect(screen.getByRole('status').getAttribute('data-tone')).toBe('warn')
  const [link, other] = screen.getAllByRole('alert')
  expect(link!.textContent).toContain('기기의 orca에 연결하지 못했어요')
  expect(link!.textContent).not.toContain('Could not connect')
  expect(other!.textContent).toBe('unknown raw error')
  fireEvent.click(screen.getAllByRole('button', { name: '닫기' })[0]!)
  expect(onDismiss).toHaveBeenCalledWith('1')
})
