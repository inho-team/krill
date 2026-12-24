import type { AgentImage } from '@pitter/protocol'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { AgentItems } from '../src/agent/AgentItems.js'
import { I18nProvider } from '../src/i18n/index.js'

const show = (image: (item: string, index: number) => Promise<AgentImage>) =>
  render(
    <I18nProvider lang="ko">
      <AgentItems
        items={[{ id: 'u1', revision: 0, kind: 'user', text: '봐 줘', files: ['a.png', 'b.png', 'c.pdf'], images: 2 }]}
        working={false}
        visuals={{ read: async () => ({ ok: false, reason: 'missing' }), image }}
        onApprove={() => {}}
        onAnswer={async () => 'sent'}
      />
    </I18nProvider>,
  )

test('붙인 그림을 보여 주고, 누르면 크게 연다. 읽지 못한 그림과 파일은 이름만 보인다', async () => {
  const image = vi.fn(async (_item: string, index: number): Promise<AgentImage> =>
    index === 0 ? { ok: true, mimeType: 'image/png', data: 'QUJD' } : { ok: false },
  )
  show(image)
  const open = await screen.findByRole('button', { name: 'a.png 크게 보기' })
  expect(image.mock.calls.map(([item, index]) => [item, index])).toEqual([
    ['u1', 0],
    ['u1', 1],
  ])
  expect(open.querySelector('img')!.src).toBe('data:image/png;base64,QUJD')
  expect([...document.querySelectorAll('[data-attached]')].map((e) => e.textContent)).toEqual(['b.png', 'c.pdf'])
  fireEvent.click(open)
  expect(screen.getByRole('dialog', { name: 'a.png' })).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('읽다가 끊겨도 이름은 남는다', async () => {
  show(async () => {
    throw new Error('끊김')
  })
  expect(await screen.findByText('a.png')).toBeTruthy()
})
