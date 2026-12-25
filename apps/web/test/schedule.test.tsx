import { fireEvent, render, screen } from '@testing-library/react'
import { test, expect, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'
import { Schedule } from '../src/schedule/Schedule.js'
test('일정을 등록하고 완료, 수정, 삭제한다', async () => {
  const store = createPitterStore(fakeClient().client)
  render(<Schedule store={store} close={() => {}} openTicket={() => {}} />)
  const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
  await click('New event')
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Lunch' } })
  await click('Save')
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Lunch' }))
  await screen.findByRole('checkbox', { name: 'Lunch', checked: true })
  await click('Lunch')
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Coffee' } })
  await click('Save')
  await click('Coffee')
  vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
  await click('Delete')
  await screen.findByText('No events for this day.')
  expect((await store.client.schedule.list()).items).toEqual([])
  vi.restoreAllMocks()
})

test('반복 일정은 해당 날짜만 완료하고 연결한 티켓을 연다', async () => {
  const store = createPitterStore(fakeClient().client)
  await store.createTicket({ title: 'Review' })
  const open = vi.fn()
  render(<Schedule store={store} close={() => {}} openTicket={open} />)
  fireEvent.click(await screen.findByRole('button', { name: 'New event' }))
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Standup' } })
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-20' } })
  fireEvent.change(screen.getByLabelText('Repeat'), { target: { value: 'weekly' } })
  const select = screen.getByLabelText('Linked ticket') as HTMLSelectElement
  const id = select.options[1]!.value
  fireEvent.change(select, { target: { value: id } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Standup' }))
  await screen.findByRole('checkbox', { name: 'Standup', checked: true })
  fireEvent.click(screen.getByRole('button', { name: '2026-12-27' }))
  expect(screen.getByRole('checkbox', { name: 'Standup', checked: false })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'PIT-1' }))
  expect(open).toHaveBeenCalledWith(id)
})

test('빠른 입력을 확인한 뒤 저장하고 주간 보기에서 날짜를 옮긴다', async () => {
  const store = createPitterStore(fakeClient().client)
  render(<Schedule store={store} close={() => {}} openTicket={() => {}} />)
  const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
  fireEvent.change(await screen.findByLabelText('Quick add'), { target: { value: '2026-12-22 오후 2시 회의 #Krill' } })
  await click('Review event')
  expect((screen.getByLabelText('Start time') as HTMLInputElement).value).toBe('14:00')
  fireEvent.change(screen.getByLabelText('List'), { target: { value: 'Work' } })
  await click('Save')
  await click('Week')
  fireEvent.dragStart(screen.getByRole('button', { name: '회의' }))
  fireEvent.drop(screen.getByRole('button', { name: '2026-12-23' }))
  await screen.findByRole('button', { name: '2026-12-23', pressed: true })
  expect((await store.client.schedule.list()).items[0]).toMatchObject({
    title: '회의',
    list: 'Work',
    tags: ['Krill'],
    date: '2026-12-23',
  })
  await click('Day')
  expect(screen.getByRole('button', { name: '회의' })).toBeTruthy()
})
