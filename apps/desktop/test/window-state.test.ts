import { expect, test } from 'vitest'
import { DEFAULT_BACKGROUND, DEFAULT_SIZE, MIN_SIZE, restoreState } from '../src/window-state.js'

const screen = [{ x: 0, y: 0, width: 1920, height: 1080 }]

test('restores saved bounds and clamps to min size', () => {
  expect(restoreState({ x: 100, y: 80, width: 800, height: 500, maximized: true }, screen)).toEqual({
    bounds: { x: 100, y: 80, width: MIN_SIZE.width, height: MIN_SIZE.height },
    maximized: true,
    background: DEFAULT_BACKGROUND,
  })
  expect(restoreState(undefined, screen)).toEqual({
    bounds: { ...DEFAULT_SIZE },
    maximized: false,
    background: DEFAULT_BACKGROUND,
  })
})

test('ignores bounds outside every display', () => {
  expect(restoreState({ x: 5000, y: 3000, width: 1300, height: 800 }, screen)).toEqual({
    bounds: { width: 1300, height: 800 },
    maximized: false,
    background: DEFAULT_BACKGROUND,
  })
})

test('opens the window with the last background color and drops values that are not colors', () => {
  const saved = { x: 100, y: 80, width: 1300, height: 800 }
  expect(restoreState({ ...saved, background: '#0a171f' }, screen).background).toBe('#0a171f')
  expect(restoreState({ ...saved, background: 'url(x)' }, screen).background).toBe(DEFAULT_BACKGROUND)
})
