import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { StatusBar } from '../src/chrome/StatusBar.js'
import { I18nProvider } from '../src/i18n/index.js'

test('버전, 열린 터미널 수, 연결된 원격 기기 수를 보여 준다', () => {
  render(
    <I18nProvider lang="en">
      <StatusBar version="0.1.0" openTerminals={5} remoteConnected={2} />
    </I18nProvider>,
  )
  expect(screen.getByText('krill v0.1.0')).toBeTruthy()
  expect(screen.getByLabelText('5 open terminals')).toBeTruthy()
  expect(screen.getByLabelText('2 remote devices connected')).toBeTruthy()
})
