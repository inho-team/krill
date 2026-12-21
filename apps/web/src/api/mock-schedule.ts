import { changeSchedule, type ScheduleSnapshot } from '@krill/protocol'
import type { KrillClient } from './client.js'
export function mockSchedule(): KrillClient['schedule'] {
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

export function mockCalendar(): KrillClient['calendar'] {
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
