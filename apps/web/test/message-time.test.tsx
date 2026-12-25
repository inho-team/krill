import { act, render } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { MessageCalendar, MessageTime } from '../src/agent/MessageTime.js'
test('해가 바뀌어도 어제 보낸 글은 어제로 표시하고 더 오래된 글에는 연도를 붙인다', () => {
  vi.useFakeTimers()
  try {
    const at = new Date(2026, 11, 31, 23, 59, 50)
    vi.setSystemTime(at)
    const { container, unmount } = render(
      <I18nProvider lang="ko">
        <MessageCalendar>
          <MessageTime at={at.getTime()} />
          <MessageTime at={new Date(2026, 11, 29, 12).getTime()} />
          <MessageTime at={NaN} />
        </MessageCalendar>
      </I18nProvider>,
    )
    const times = container.querySelectorAll('time')
    expect(times.length).toBe(2)
    expect(times[0]!.textContent).not.toContain('어제')
    expect(times[0]!.dateTime).toBe(at.toISOString())
    expect(times[0]!.title).toContain('2026')
    expect(times[1]!.textContent).not.toContain('2026')
    act(() => vi.advanceTimersByTime(30000))
    expect(times[0]!.textContent).toContain('어제')
    expect(times[1]!.textContent).toContain('2026')
    unmount()
  } finally {
    vi.useRealTimers()
  }
})
