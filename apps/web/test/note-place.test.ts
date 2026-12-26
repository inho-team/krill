import { expect, test } from 'vitest'
import { contain, placeCard } from '../src/browser/note-place.js'

const area = { width: 1000, height: 600 }
const card = { width: 350, height: 240 }
const at = (x: number, y: number, width = 100, height = 40) => ({ x, y, width, height })

test('places the card at the first fit among below, above, right and left', () => {
  expect(placeCard(at(450, 100), card, area)).toEqual({ left: 325, top: 150 })
  expect(placeCard(at(450, 500), card, area)).toEqual({ left: 325, top: 250 })
  expect(placeCard(at(100, 200, 100, 200), card, area)).toEqual({ left: 210, top: 180 })
  expect(placeCard(at(800, 200, 100, 200), card, area)).toEqual({ left: 440, top: 180 })
})

test('stays inside the pane even without a fit or with an element at the edge', () => {
  expect(placeCard(at(0, 0, 1000, 600), card, area)).toEqual({ left: 325, top: 348 })
  expect(placeCard(at(0, 0), card, area).left).toBe(12)
  expect(placeCard(at(950, 0), card, area).left).toBe(638)
})

test('centers a screen narrower than the pane, and fills the pane when the size is unknown', () => {
  expect(contain({ width: 780, height: 1200 }, area)).toEqual({ x: 305, y: 0, width: 390, height: 600 })
  expect(contain({ width: 0, height: 0 }, area)).toEqual({ x: 0, y: 0, ...area })
})
