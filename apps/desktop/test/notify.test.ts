import { expect, test } from 'vitest'
import { desktopAlerts } from '../src/notify.js'

test('does not show when the window is in front, shows otherwise, and opens the window on click', () => {
  let focused = true
  const shown: { title: string; body: string }[] = []
  let opened = 0
  const alert = desktopAlerts({
    focused: () => focused,
    show: (n, onClick) => {
      shown.push(n)
      onClick()
    },
    open: () => opened++,
  })
  alert({ title: 'Seoha needs you', body: 'Open Pitter to answer.', tag: 's' })
  expect(shown).toEqual([])
  focused = false
  alert({ title: 'Seoha needs you', body: 'Open Pitter to answer.', tag: 's' })
  expect(shown).toEqual([{ title: 'Seoha needs you', body: 'Open Pitter to answer.' }])
  expect(opened).toBe(1)
})
