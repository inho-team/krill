// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { Notices } from '../src/chrome/Notices.js'
import { I18nProvider } from '../src/i18n/index.js'

afterEach(cleanup)

test('종류를 나눠 보이고, orca의 연결 오류를 화면 언어로 바꾼다', () => {
  const onDismiss = vi.fn()
  render(
    <I18nProvider lang="ko">
      <Notices
        onDismiss={onDismiss}
        notices={[
          { id: '1', message: '이 Mac의 Codex: 주간 한도 92%', tone: 'warn' },
          { id: '2', message: 'Could not connect to the remote Orca runtime.', tone: 'error' },
          { id: '3', message: '모르는 오류 원문' },
        ]}
      />
    </I18nProvider>,
  )
  expect(screen.getByRole('status').getAttribute('data-tone')).toBe('warn')
  const [link, other] = screen.getAllByRole('alert')
  expect(link!.textContent).toContain('기기의 orca에 연결하지 못했어요')
  expect(link!.textContent).not.toContain('Could not connect')
  expect(other!.textContent).toBe('모르는 오류 원문')
  fireEvent.click(screen.getAllByRole('button', { name: '닫기' })[0]!)
  expect(onDismiss).toHaveBeenCalledWith('1')
})
