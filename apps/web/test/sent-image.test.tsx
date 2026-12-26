import type { AgentImage } from '@pitter/protocol'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { AgentItems } from '../src/agent/AgentItems.js'
import { I18nProvider } from '../src/i18n/index.js'

const show = (image: (item: string, index: number) => Promise<AgentImage>) =>
  render(
    <I18nProvider lang="ko">
      <AgentItems
        items={[
          { id: 'u1', revision: 0, kind: 'user', text: 'Take a look', files: ['a.png', 'b.png', 'c.pdf'], images: 2 },
        ]}
        working={false}
        visuals={{ read: async () => ({ ok: false, reason: 'missing' }), image }}
        onApprove={() => {}}
        onAnswer={async () => 'sent'}
      />
    </I18nProvider>,
  )

test('shows attached images and enlarges them on click; unreadable images and files show only their names', async () => {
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

test('keeps the name when reading is interrupted', async () => {
  show(async () => {
    throw new Error('끊김')
  })
  expect(await screen.findByText('a.png')).toBeTruthy()
})
