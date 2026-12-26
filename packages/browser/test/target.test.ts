import { expect, test } from 'vitest'
import { parseTarget } from '../src/target.js'

test.each([
  ['@3', { by: 'ref', ref: 3 }],
  ['ref=12', { by: 'ref', ref: 12 }],
  ['loc=role:button[name=Save]', { by: 'role', role: 'button', name: 'Save' }],
  ['loc=role:link', { by: 'role', role: 'link' }],
  ['loc=role:button[name="Close [x] \\"now\\""]', { by: 'role', role: 'button', name: 'Close [x] "now"' }],
  ['loc=role:button[name=  two   words ]', { by: 'role', role: 'button', name: 'two words' }],
  ['loc=css:#a > b[name=x]', { by: 'css', css: '#a > b[name=x]' }],
  ['text=Saved', { by: 'text', text: 'Saved' }],
])('%s', (s, want) => expect(parseTarget(s)).toEqual(want))

test.each([
  '',
  'Save',
  '#id',
  'ref=',
  'ref=0',
  '@x',
  'loc=role:',
  'loc=role:button[name=]',
  'loc=role:button[label=a]',
  'loc=css: ',
  'text= ',
])('an unknown target %j reports how to write one', (s) =>
  expect(() => parseTarget(s)).toThrow(
    expect.objectContaining({ code: 'bad_request', message: expect.stringContaining('loc=role:') }),
  ),
)
