import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { SpacesTree } from '../src/chrome/SpacesTree.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, sampleTree, summary } from './fake-client.js'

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

test('에이전트 세션은 그 워크트리 아래, 터미널 에이전트는 터미널 줄에 상태로 나온다', () => {
  const opened: string[] = []
  const wt = sampleTree[0]!.worktrees.find((w) => w.terminals.length > 0)!
  const term = wt.terminals[0]!
  renderTree({
    agents: {
      h1: [
        summary({ sessionId: 's1', worktreeId: wt.id, title: 'Review PR', status: 'attention' }),
        summary({ sessionId: term.id, terminalId: term.id, worktreeId: wt.id, title: 'tui', status: 'working' }),
        summary({ sessionId: 's3', worktreeId: 'gone', title: 'Docs', agent: 'codex' }),
      ],
    },
    spaces: [
      { id: 'sp', name: 'Shop', state: 'agent', running: false, pages: [], session: { hostId: 'h1', sessionId: 's1' } },
    ],
    onOpenAgent: (h, s) => opened.push(`${h}/${s}`),
    onSpace: (id) => opened.push(id),
  })
  const review = screen.getByText('Review PR').closest<HTMLElement>('[data-kind="agent"]')!
  expect(review.querySelector('[data-engine="claude"] svg')).toBeTruthy()
  expect(within(review).getByText('Needs you')).toBeTruthy()
  fireEvent.click(screen.getByText('Review PR'))
  fireEvent.click(within(review).getByRole('button', { name: 'Open browser space' }))
  // 터미널에서 도는 에이전트는 줄을 따로 만들지 않는다.
  expect(screen.queryByText('tui')).toBeNull()
  const row = document.querySelector<HTMLElement>(`[data-terminal-id="${term.id}"]`)!
  expect(within(row).getByText('In progress')).toBeTruthy()
  fireEvent.click(within(screen.getByRole('group', { name: 'Other sessions' })).getByText('Docs'))
  fireEvent.click(within(screen.getByRole('group', { name: 'Browser spaces' })).getByText('Shop'))
  expect(opened).toEqual(['h1/s1', 'sp', 'h1/s3', 'sp'])
})

test('연결한 기기가 없어도 브라우저 공간은 연다', () => {
  const opened: string[] = []
  renderTree({
    hosts: [],
    empty: <p>No devices</p>,
    spaces: [{ id: 'sp', name: 'Shop', state: 'agent', running: false, pages: [] }],
    onSpace: (id) => opened.push(id),
  })
  expect(screen.getByText('No devices')).toBeTruthy()
  fireEvent.click(screen.getByText('Shop'))
  expect(opened).toEqual(['sp'])
})
