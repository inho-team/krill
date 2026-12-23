import { expect, test } from 'vitest'
import { desktopAlerts } from '../src/notify.js'

test('창이 앞에 있으면 띄우지 않고, 아니면 띄우며 누르면 창을 연다', () => {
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
