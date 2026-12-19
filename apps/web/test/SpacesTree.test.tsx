import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { SpacesTree } from '../src/chrome/SpacesTree.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, sampleTree } from './fake-client.js'

const noop = () => undefined
const renderTree = (props: Partial<Parameters<typeof SpacesTree>[0]> = {}) =>
  render(
    <I18nProvider lang="en">
      <SpacesTree
        hosts={[connectedHost()]}
        trees={{ h1: sampleTree }}
        selected={undefined}
        onSelectWorktree={noop}
        onOpenTerminal={noop}
        onNewTerminal={noop}
        {...props}
      />
    </I18nProvider>,
  )

test('기기 > 저장소 > 워크트리 > 터미널 행을 그린다', () => {
  renderTree()
  expect(screen.getByText('MacBook')).toBeTruthy()
  expect(screen.getByText('krill')).toBeTruthy()
  expect(screen.getByText('main')).toBeTruthy()
  expect(screen.getByText('feat/desktop-tabs')).toBeTruthy()
  expect(screen.getByText('zsh')).toBeTruthy()
})

test('기본 브랜치 워크트리는 강조 아이콘과 600 굵기', () => {
  renderTree()
  const main = screen.getByText('main')
  expect(main.style.fontWeight).toBe('600')
  expect(main.closest('[data-kind="worktree"]')?.querySelector('[data-icon="default-branch"]')).toBeTruthy()
  const other = screen.getByText('feat/desktop-tabs')
  expect(other.style.fontWeight).toBe('400')
})

test('연결이 끊긴 기기는 다시 시도할 시각을 보여 준다', () => {
  const retryAt = Date.now() + 5000
  renderTree({ hosts: [connectedHost({ state: 'disconnected', reason: 'ECONNREFUSED', retryAt })], trees: {} })
  expect(screen.getByText(/Disconnected/)).toBeTruthy()
  expect(screen.getByTitle(/ECONNREFUSED/)).toBeTruthy()
  expect(screen.getByText(/retry in \d+s/)).toBeTruthy()
})

test('검증하지 않은 orca 버전은 배지로 알린다', () => {
  renderTree({ hosts: [connectedHost({ verified: false, appVersion: '1.4.400' })] })
  expect(screen.getByTitle(/1\.4\.400 has not been verified/)).toBeTruthy()
  expect(screen.getByText('Unverified')).toBeTruthy()
})
