import { fireEvent, render, screen, within } from '@testing-library/react'
import type { TreeRepo } from '@pitter/protocol'
import { beforeEach, expect, test } from 'vitest'
import { SpacesTree } from '../src/chrome/SpacesTree.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, sampleTree, summary } from './fake-client.js'

beforeEach(() => localStorage.clear())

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

const row = (id: string, over: Partial<TreeRepo['worktrees'][number]> = {}) => ({
  id,
  branch: id,
  isMain: false,
  displayName: id,
  terminals: [],
  ...over,
})
const family: TreeRepo[] = [
  { id: 'a', name: 'alpha', worktrees: [row('parent'), row('child', { parentId: 'parent', pinned: true })] },
  { id: 'b', name: 'beta', group: { id: 'g', name: 'Work' }, worktrees: [row('guest', { parentId: 'parent' })] },
]
const fold = () => screen.getByRole('button', { name: /^Children of parent/ })

test('자식은 부모 아래에 한 번만 나오고 원래 저장소 줄은 다른 곳의 개수를 적는다', () => {
  renderTree({ trees: { h1: family } })
  expect(screen.getAllByText('guest')).toHaveLength(1)
  const guest = screen.getByText('guest').closest<HTMLElement>('[data-kind="worktree"]')!
  expect(guest.closest('[data-kind="repo"]')!.textContent).toContain('alpha')
  expect(within(guest).getByText('beta')).toBeTruthy()
  expect(guest.querySelector('[data-depth="2"]')).toBeTruthy()
  // 같은 저장소의 자식에는 저장소 이름을 되풀이하지 않는다.
  const child = screen.getByText('child').closest<HTMLElement>('[data-kind="worktree"]')!
  expect(child.querySelector('[data-repo-tag]')).toBeNull()
  expect(screen.getAllByRole('img', { name: 'Favorite' })).toHaveLength(1)
  expect(within(child).getByRole('img', { name: 'Favorite' })).toBeTruthy()
  expect(within(screen.getByRole('group', { name: 'Work' })).getByText('Elsewhere: 1')).toBeTruthy()
  expect(fold().textContent).toBe('Children: 2')
})

test('하위를 접으면 숨은 자식의 상태가 부모에 보이고, 접힘은 다시 열어도 남는다', () => {
  const picked: string[] = []
  const props = {
    trees: { h1: family },
    agents: { h1: [summary({ worktreeId: 'guest', title: 'Ask', status: 'attention' })] },
    onSelectWorktree: (r: { worktreeId: string }) => picked.push(r.worktreeId),
  }
  const view = renderTree(props)
  const parent = () => screen.getByText('parent').closest<HTMLElement>('[data-kind="worktree"]')!
  expect(within(parent()).queryByRole('img')).toBeNull()
  fireEvent.click(fold())
  expect(screen.queryByText('child')).toBeNull()
  expect(within(parent()).getByRole('img', { name: 'Needs you' })).toBeTruthy()
  // 접고 펼치는 일은 워크트리를 고르지 않는다.
  expect(picked).toEqual([])
  view.unmount()
  renderTree(props)
  expect(fold().getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(fold())
  expect(screen.getByText('child')).toBeTruthy()
})

test('화살표 키로 줄을 옮기고 접고 펼친다', () => {
  renderTree({ trees: { h1: family } })
  const parent = screen.getByText('parent').closest('button')!
  const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key })
  parent.focus()
  press('ArrowDown')
  expect(document.activeElement!.textContent).toContain('child')
  press('ArrowLeft')
  expect(document.activeElement).toBe(parent)
  press('ArrowLeft')
  expect(screen.queryByText('child')).toBeNull()
  expect(document.activeElement).toBe(parent)
  press('ArrowRight')
  press('ArrowRight')
  expect(document.activeElement!.textContent).toContain('child')
  press('ArrowUp')
  press('ArrowUp')
  expect(document.activeElement!.textContent).toContain('alpha')
})

test('같은 id의 워크트리라도 기기마다 따로 접힌다', () => {
  renderTree({
    hosts: [connectedHost(), connectedHost({ id: 'h2', name: 'Mini' })],
    trees: { h1: family, h2: family },
  })
  fireEvent.click(screen.getAllByRole('button', { name: /^Children of parent/ })[0]!)
  expect(screen.getAllByText('child')).toHaveLength(1)
})

test('숨긴 저장소의 세션은 다른 세션에 넣지 않는다', () => {
  const gone = { worktreeId: 'gone', agent: 'codex' }
  renderTree({
    agents: {
      h1: [
        summary({ ...gone, sessionId: 's1', title: 'Docs' }),
        summary({ ...gone, sessionId: 's2', title: 'Secret', hidden: true }),
      ],
    },
  })
  expect(within(screen.getByRole('group', { name: 'Other sessions' })).getByText('Docs')).toBeTruthy()
  expect(screen.queryByText('Secret')).toBeNull()
})
