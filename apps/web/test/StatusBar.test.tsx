import type { EngineUsage } from '@pitter/protocol'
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
  expect(screen.getByText('Pitter v0.1.0')).toBeTruthy()
  expect(screen.getByLabelText('5 open terminals')).toBeTruthy()
  expect(screen.getByLabelText('2 remote devices connected')).toBeTruthy()
})

test('엔진마다 로고와 사용량을 내고, 쓰지 않는 Gemini CLI는 뺀다', () => {
  const engine = (name: EngineUsage['engine'], usedPercent: number): EngineUsage => ({
    engine: name,
    status: 'ok',
    windows: [{ kind: 'weekly', usedPercent }],
  })
  const { container } = render(
    <I18nProvider lang="en">
      <StatusBar
        version="0.1.0"
        openTerminals={0}
        remoteConnected={0}
        usage={{
          hostId: 'h1',
          engines: [
            engine('claude', 68),
            engine('codex', 56),
            engine('antigravity', 26),
            { engine: 'gemini', status: 'unavailable', windows: [] },
          ],
        }}
      />
    </I18nProvider>,
  )
  const marks = [...container.querySelectorAll('[data-engine]')]
  expect(marks.map((m) => m.getAttribute('data-engine'))).toEqual(['claude', 'codex', 'antigravity'])
  expect(marks.every((m) => m.querySelector('svg, img'))).toBe(true)
  expect([...container.querySelectorAll('[data-pct]')].map((p) => p.textContent)).toEqual(['68', '56', '26'])
})
