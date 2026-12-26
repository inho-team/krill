// @vitest-environment jsdom
import { DaemonFailure, type ApiError } from '@pitter/protocol'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { refusedText } from '../src/api/daemon-failure.js'
import { Notices } from '../src/chrome/Notices.js'
import { I18nProvider, translator } from '../src/i18n/index.js'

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

test.each([
  ['ko', '터미널을 시작하지 못했어요. 작업 폴더가 있는지 확인해 주세요.'],
  ['en', 'Couldn’t start the terminal. Check that the working folder exists.'],
] as const)('shows a daemon failure in the screen language (%s) and keeps the original as a tooltip', (lang, text) => {
  render(
    <I18nProvider lang={lang}>
      <Notices
        notices={[{ id: '1', message: 'No such file or directory', daemonFailure: 'start_failed' }]}
        onDismiss={() => undefined}
      />
    </I18nProvider>,
  )
  expect(screen.getByRole('alert').textContent).toBe(text)
  expect(screen.getByText(text).title).toBe('No such file or directory')
})

test('every daemon failure has Korean and English text', () => {
  for (const failure of DaemonFailure.options) {
    const e = { code: 'internal', message: 'original', daemonFailure: failure } as const
    expect(refusedText(e, translator('ko'))).toMatch(/[가-힣].*요\.$/)
    expect(refusedText(e, translator('en'))).not.toMatch(/[가-힣]|original/)
  }
  const later = { code: 'internal', message: 'original', daemonFailure: 'added_later' } as unknown as ApiError
  expect(refusedText(later, translator('ko'))).toBe('Pitter 데몬이 요청을 처리하지 못했어요.')
  expect(refusedText({ code: 'internal', message: 'original' }, translator('ko'))).toBe('original')
})
