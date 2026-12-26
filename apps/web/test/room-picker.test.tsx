import { DEFAULT_PERSONALITY, emptyChannels, type Member, type Team } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState, type ComponentProps } from 'react'
import { expect, test } from 'vitest'
import { RoomView } from '../src/chrome/RoomView.js'
import { I18nProvider } from '../src/i18n/index.js'

const member = (id: string, name: string): Member => ({
  id,
  name,
  color: '#4B76D1',
  role: '검토',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  createdAt: 1,
})
const members = [member('a', '민수'), member('b', '서하')]
const room = { id: 'r', name: '개발', leadId: 'a', participants: members.map((m) => ({ memberId: m.id, ref: null })) }
const team = { id: 't', name: '백엔드', memberIds: ['b'], leadId: null } as unknown as Team
type Props = ComponentProps<typeof RoomView>

function Room() {
  const [draft, write] = useState('')
  const rooms = { data: { ...emptyChannels(), rooms: [room] }, room, roomId: 'r', draft, write } as unknown
  const props = {
    rooms: rooms as Props['rooms'],
    members,
    teams: [team],
    spaces: [],
    workflows: [],
    skills: async () => [
      { name: 'my-test', description: '시험' },
      { name: 'deploy', description: '배포' },
    ],
  } as unknown as Props
  return (
    <I18nProvider lang="ko">
      <RoomView {...props} />
    </I18nProvider>
  )
}
const type = async (value: string) => {
  const field = screen.getByRole<HTMLTextAreaElement>('textbox')
  fireEvent.change(field, { target: { value, selectionStart: value.length, selectionEnd: value.length } })
  await act(() => new Promise((r) => setTimeout(r, 20)))
  return field
}

test('채널에서 /로 스킬을, @로 팀과 팀원을 찾아 넣는다', async () => {
  render(<Room />)
  const field = await type('/test')
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('/my-test')])
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(field.value).toBe('/my-test ')
  await type('@')
  expect(screen.getAllByRole('option').map((o) => o.querySelector('strong')!.textContent)).toEqual([
    '@백엔드',
    '@민수',
    '@서하',
    '@all',
  ])
  await type('@백')
  fireEvent.click(screen.getByRole('option'))
  expect(field.value).toBe('@백엔드 ')
  // 부른 팀의 팀원이 받는 사람으로 보인다.
  expect(document.querySelector('.room-compose > div:last-child small')?.textContent).toMatch(/^서하 ·/)
})
