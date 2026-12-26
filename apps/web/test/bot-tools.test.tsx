import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { BotToolAction } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { createMockBotTools } from '../src/api/mock-bot-tools.js'
import { BotTools, type BotToolsClient } from '../src/chrome/BotTools.js'
import { I18nProvider } from '../src/i18n/index.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
async function show(memberId = 'm1', inner: BotToolsClient = createMockBotTools('m1')) {
  const acts: BotToolAction[] = []
  const client: BotToolsClient = {
    ...inner,
    act: (a) => {
      acts.push(a)
      return inner.act(a)
    },
  }
  render(
    <I18nProvider lang="ko">
      <BotTools
        memberId={memberId}
        client={client}
        members={[
          { id: 'm1', name: '하루' },
          { id: 'm2', name: '보리' },
        ]}
      />
    </I18nProvider>,
  )
  await flush()
  return acts
}
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await flush()
  await flush()
}

test('대기 판의 파일과 바뀐 곳을 읽은 뒤 본 해시로 승인한다', async () => {
  const acts = await show()
  expect(screen.getByText('만든 도구', { selector: 'b' }).textContent).toBe('만든 도구 1')
  expect(screen.getByText('승인 대기')).toBeTruthy()
  // 펼치기 전에는 파일을 보여 주지 않는다.
  expect(screen.queryByText(/execFileSync/)).toBeNull()
  await press(/pr-summary/)
  expect(screen.getByRole('button', { name: '1판 · 실행 중인 판' }).getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByRole('button', { name: '2판 · 승인 대기' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('node main.mjs')).toBeTruthy()
  // 새 파일과 바뀐 파일을 표시하고, 바뀐 파일은 승인된 내용도 볼 수 있다.
  expect(within(screen.getByText('lib/args.mjs').closest('summary')!).getByText('새 파일')).toBeTruthy()
  expect(within(screen.getByText('main.mjs').closest('summary')!).getByText('바뀜')).toBeTruthy()
  expect(screen.getByText('tool.json').closest('summary')!.querySelector('i')).toBeNull()
  // 바뀐 파일은 승인된 판과의 줄 단위 차이로 보여 준다.
  const diff = screen.getByText('main.mjs').closest('details')!.querySelector('.bot-tool-diff')!
  expect(diff.querySelector('.del')!.textContent).toContain("'main..'")
  expect(diff.querySelector('.add')!.textContent).toContain("import { base } from './lib/args.mjs'")
  expect(diff.textContent).toContain("  import { execFileSync } from 'node:child_process'")
  await press('2판 승인')
  expect(acts).toEqual([{ kind: 'approve', id: 'mock-tool', n: 2, hash: '2'.repeat(64) }])
  expect(screen.getByRole('button', { name: '2판 · 실행 중인 판' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /판 승인/ })).toBeNull()
  expect(screen.getByText('승인')).toBeTruthy()
})

test('거절은 이유를 함께 보내고, 끄기와 지우기는 한 번 더 확인한다', async () => {
  const acts = await show()
  await press(/pr-summary/)
  await press('거절')
  fireEvent.change(screen.getByLabelText('거절 이유(봇에게 전달)'), {
    target: { value: ' 네트워크 호출을 빼 주세요 ' },
  })
  await press('거절 확정')
  expect(acts[0]).toEqual({ kind: 'reject', id: 'mock-tool', n: 2, reason: '네트워크 호출을 빼 주세요' })
  // 거절해도 승인된 1판은 실행된다.
  expect(screen.getByRole('button', { name: '1판 · 실행 중인 판' }).getAttribute('aria-pressed')).toBe('true')
  await press('끄기')
  expect(acts[1]).toEqual({ kind: 'off', id: 'mock-tool', off: true })
  expect(screen.getByText('꺼짐')).toBeTruthy()
  expect(screen.getByRole('button', { name: '켜기' })).toBeTruthy()
  await press('지우기')
  expect(acts).toHaveLength(2)
  await press('모든 판 지우기')
  expect(acts[2]).toEqual({ kind: 'delete', id: 'mock-tool' })
  expect(screen.getByText('만든 도구', { selector: 'b' }).textContent).toBe('만든 도구 0')
  expect(screen.getByText(/아직 만든 도구가 없어요/)).toBeTruthy()
})

test('다른 봇의 도구는 보이지 않는다', async () => {
  await show('m2')
  expect(screen.getByText('만든 도구', { selector: 'b' }).textContent).toBe('만든 도구 0')
  expect(screen.queryByText('pr-summary')).toBeNull()
})

test('그 사이 판이 바뀌어 승인이 거절되면 이유를 보여 준다', async () => {
  const inner = createMockBotTools('m1')
  await show('m1', {
    ...inner,
    act: async () => {
      throw new Error('그 사이 판이 바뀌었어요. 다시 확인해 주세요.')
    },
  })
  await press(/pr-summary/)
  await press('2판 승인')
  expect(screen.getByRole('alert').textContent).toContain('그 사이 판이 바뀌었어요')
  expect(screen.getByRole('button', { name: '2판 승인' })).toBeTruthy()
})

test('다른 봇의 도구를 배정하고 거둔다', async () => {
  const acts = await show('m2')
  expect(screen.getByText('만든 도구', { selector: 'b' }).textContent).toBe('만든 도구 0')
  expect(screen.getByText('배정받은 도구', { selector: 'b' }).textContent).toBe('배정받은 도구 0 / 16')
  const box = screen.getByRole('checkbox', { name: /pr-summary · 하루/ }) as HTMLInputElement
  expect(box.checked).toBe(false)
  fireEvent.click(box)
  await flush()
  await flush()
  expect(screen.getByText('배정받은 도구', { selector: 'b' }).textContent).toBe('배정받은 도구 1 / 16')
  fireEvent.click(screen.getByRole('checkbox', { name: /pr-summary · 하루/ }))
  await flush()
  await flush()
  expect(acts).toEqual([
    { kind: 'share', id: 'mock-tool', memberId: 'm2', on: true },
    { kind: 'share', id: 'mock-tool', memberId: 'm2', on: false },
  ])
  expect(screen.getByText('배정받은 도구', { selector: 'b' }).textContent).toBe('배정받은 도구 0 / 16')
})

test('전에 승인한 판으로 되돌린다', async () => {
  const acts = await show()
  await press(/pr-summary/)
  await press('2판 승인')
  // 실행 중인 판에는 되돌리기가 없다.
  expect(screen.queryByRole('button', { name: /되돌리기/ })).toBeNull()
  await press(/^1판/)
  await press('1판으로 되돌리기')
  expect(acts.at(-1)).toEqual({ kind: 'restore', id: 'mock-tool', n: 1 })
  expect(screen.getByRole('button', { name: '1판 · 실행 중인 판' })).toBeTruthy()
})

test('주인 없는 도구를 이 봇에게 넘긴다', async () => {
  const inner = createMockBotTools('m1')
  await inner.act({ kind: 'transfer', id: 'mock-tool', ownerId: null as unknown as string })
  const acts = await show('m2', inner)
  expect(screen.getByText('주인 없는 도구', { selector: 'b' }).textContent).toBe('주인 없는 도구 1')
  await press(/pr-summary/)
  await press('이 봇에게 넘기기')
  expect(acts).toEqual([{ kind: 'transfer', id: 'mock-tool', ownerId: 'm2' }])
  expect(screen.getByText('만든 도구', { selector: 'b' }).textContent).toBe('만든 도구 1')
  expect(screen.queryByText(/주인 없는 도구/)).toBeNull()
})
