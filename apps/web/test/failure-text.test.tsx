// @vitest-environment jsdom
import { BrowserFailure, ConnectionFailure, FileFailure, type ApiErrorCode } from '@pitter/protocol'
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, test } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { MOCK_CONNECTIONS } from '../src/api/mock-connections.js'
import { createPitterStore } from '../src/api/store.js'
import { browserErrorText } from '../src/browser/AddressBar.js'
import { ConnectionsRoot } from '../src/connections/ConnectionAsks.js'
import { useFailureText } from '../src/files/failure.js'
import { I18nProvider, translator, type Lang } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

afterEach(cleanup)

/** The packages describe failures in English. A screen must show them in its own language. */
const ORIGINAL = 'Original English text'
const own = (lang: Lang, text: string) => {
  expect(text).not.toContain(ORIGINAL)
  if (lang === 'ko') expect(text).toMatch(/[가-힣]/)
  else expect(text).not.toMatch(/[가-힣]/)
}
const failure = (more: object, code: ApiErrorCode = 'internal') =>
  new ApiFailure({ code, message: ORIGINAL, ...more } as ConstructorParameters<typeof ApiFailure>[0])

test.each(['ko', 'en'] as const)('shows every page action failure in the screen language (%s)', (lang) => {
  const t = translator(lang)
  for (const browserFailure of BrowserFailure.options) own(lang, browserErrorText(failure({ browserFailure }), t))
  expect(browserErrorText(failure({ browserFailure: 'added_later' }), t)).toBe(ORIGINAL)
  expect(browserErrorText(failure({}), t)).toBe(ORIGINAL)
})

test.each(['ko', 'en'] as const)('shows every SFTP failure in the screen language (%s)', (lang) => {
  const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider lang={lang}>{children}</I18nProvider>
  const { result } = renderHook(() => useFailureText(), { wrapper })
  for (const why of FileFailure.options) own(lang, result.current(failure({ failure: why }, 'file_failed')))
})

test.each(['ko', 'en'] as const)('shows every SSH failure in the screen language (%s)', async (lang) => {
  const { id } = MOCK_CONNECTIONS[0]!
  for (const why of ConnectionFailure.options) {
    const fake = fakeClient({ connections: MOCK_CONNECTIONS })
    fake.client.connections.open = async () => ({
      state: 'failed',
      connectionId: id,
      failure: why,
      message: ORIGINAL,
    })
    const store = createPitterStore(fake.client)
    store.start()
    await act(() => new Promise((r) => setTimeout(r, 0)))
    render(
      <I18nProvider lang={lang}>
        <ConnectionsRoot store={store} />
      </I18nProvider>,
    )
    await act(async () => {
      void store.openConnection(id)
      await new Promise((r) => setTimeout(r, 0))
    })
    own(lang, screen.getByRole('alert').textContent!)
    cleanup()
  }
})
