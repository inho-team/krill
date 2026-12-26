import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { test, expect, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'
import { Schedule } from '../src/schedule/Schedule.js'

test('Google events are saved through a separate API and create no AI task or internal schedule', async () => {
  const { client } = fakeClient()
  const write = vi.fn(async () => {})
  const date = new Date().toLocaleDateString('sv-SE')
  const status = { connected: true, available: true, manage: true, temporary: false }
  client.calendar = {
    status: async () => status,
    connect: async () => status,
    disconnect: async () => ({ ...status, connected: false }),
    write,
    list: async () => [
      {
        title: 'Study',
        date,
        lastDate: date,
        time: '',
        end: '',
        note: '',
        repeat: 'once',
        id: 'evt',
        version: 'v1',
        locked: false,
        recurring: false,
      },
    ],
  }
  const store = createPitterStore(client)
  render(<Schedule store={store} close={() => {}} openTicket={() => {}} />)
  const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
  await click('Study')
  expect(screen.queryByLabelText('Automation')).toBeNull()
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Research' } })
  await click('Save to Google')
  await waitFor(() =>
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'update',
        id: 'evt',
        version: 'v1',
        event: expect.objectContaining({ title: 'Research' }),
      }),
    ),
  )
  await click('New Google event')
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Plan' } })
  await click('Save to Google')
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
  expect((await client.schedule.list()).items).toEqual([])
})

test('cancelling the Google connection leaves an error so it can be connected again', async () => {
  const { client } = fakeClient()
  client.calendar.status = async () => ({ connected: false, available: true, manage: true, temporary: false })
  client.calendar.connect = async () => {
    throw new Error('canceled')
  }
  render(<Schedule store={createPitterStore(client)} close={() => {}} openTicket={() => {}} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Google Calendar' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Connect Google account' }))
  expect((await screen.findByRole('alert')).textContent).toContain('Google Calendar request failed')
  expect((screen.getByRole('button', { name: 'Connect Google account' }) as HTMLButtonElement).disabled).toBe(false)
})
