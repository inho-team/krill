import { changeSchedule, type ScheduleSnapshot } from '@pitter/protocol'
import type { PitterClient } from './client.js'
export function mockSchedule(): PitterClient['schedule'] {
  let data: ScheduleSnapshot = { items: [], revision: 0, zone: Intl.DateTimeFormat().resolvedOptions().timeZone }
  return {
    list: async () => data,
    save: async (change) => {
      const next = changeSchedule(data, change, () => crypto.randomUUID())
      if (!next) throw new Error('Conflict')
      data = next
      return data
    },
  }
}

export function mockCalendar(): PitterClient['calendar'] {
  const status = async () => ({ connected: false, available: false, temporary: false, manage: false })
  return {
    status,
    connect: status,
    disconnect: status,
    list: async () => [],
    write: async () => {
      throw new Error('Unavailable')
    },
  }
}
