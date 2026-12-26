import { expect, test } from 'vitest'
import { findRole, findText, render, type AxNode, type FrameInput } from '../src/tree.js'

type Spec = [
  role: string,
  name: string,
  kids?: Spec[],
  extra?: { value?: string; props?: Record<string, unknown>; ignored?: boolean },
]
/** Turns a tree in short form into the CDP shape. DOM numbers are 1, 2, 3 from the front. */
function frame(id: string, spec: Spec, more: Partial<FrameInput> = {}): FrameInput {
  const nodes: AxNode[] = []
  const add = ([role, name, kids = [], extra = {}]: Spec, parentId?: string): string => {
    const n = nodes.length + 1
    const node: AxNode = {
      nodeId: `${id}${n}`,
      ignored: extra.ignored ?? false,
      role: { value: role },
      name: { value: name },
      backendDOMNodeId: n,
      childIds: [],
      ...(parentId ? { parentId } : {}),
      ...(extra.value === undefined ? {} : { value: { value: extra.value } }),
      properties: Object.entries(extra.props ?? {}).map(([k, value]) => ({ name: k, value: { value } })),
    }
    nodes.push(node)
    node.childIds = kids.map((k) => add(k, node.nodeId))
    return node.nodeId
  }
  add(spec)
  return { id, url: 'http://x.test/a', nodes, passwords: new Set(), frames: new Map(), ...more }
}
function refs() {
  const known = new Map<string, number>()
  return (f: FrameInput, n: AxNode) => {
    const k = `${f.id}/${n.backendDOMNodeId}`
    if (!known.has(k)) known.set(k, known.size + 1)
    return known.get(k)!
  }
}
const show = (f: FrameInput, o = {}, ref = refs()) => render(f, { ref, max: 12_000, ...o }).text

test('turns roles, names, values and states into indented text, and drops repeated text and empty groups', () => {
  const f = frame('m', [
    'RootWebArea',
    'Settings',
    [
      ['heading', 'My info', [['StaticText', 'My info', [['InlineTextBox', 'My info']]]], { props: { level: 2 } }],
      ['generic', '', [['generic', '', [['StaticText', 'Some  text']]]]],
      ['generic', '', []],
      ['textbox', 'Name', [['StaticText', 'krill']], { value: 'krill', props: { focusable: true, required: true } }],
      ['checkbox', 'Agree', [], { props: { focusable: true, checked: 'true' } }],
      ['button', 'Save', [['StaticText', 'Save']], { props: { focusable: true, disabled: true } }],
      ['link', 'Help', [['StaticText', 'Help']], { props: { focusable: true, url: 'http://x.test/help?q=1' } }],
      ['list', '', [['listitem', '', [['StaticText', 'One']]]]],
      ['generic', 'Try it', [], { props: { focusable: true } }],
    ],
  ])
  expect(show(f)).toBe(
    [
      'page "Settings" http://x.test/a',
      '  heading "My info" level=2',
      '  text "Some text"',
      '  textbox "Name" value="krill" required [ref=1]',
      '  checkbox "Agree" checked [ref=2]',
      '  button "Save" disabled [ref=3]',
      '  link "Help" url=/help?q=1 [ref=4]',
      '  list',
      '    listitem',
      '      text "One"',
      '  generic "Try it" [ref=5]',
    ].join('\n'),
  )
})

test('reading twice gives the same text and refs', () => {
  const f = frame('m', [
    'RootWebArea',
    '',
    [
      ['button', 'A'],
      ['button', 'A'],
    ],
  ])
  const ref = refs()
  expect(show(f, {}, ref)).toBe(show(f, {}, ref))
})

test('masks the value and inner text of a password field', () => {
  const f = frame('m', [
    'RootWebArea',
    '',
    [['textbox', 'Password', [['StaticText', 'hunter2']], { value: 'hunter2' }]],
  ])
  f.passwords.add(2)
  const text = show(f)
  expect(text).not.toContain('hunter2')
  expect(text).toContain('textbox "Password" value=(masked)')
})

test('reads only the visible area, but keeps groups that contain something visible', () => {
  const spec: Spec = [
    'RootWebArea',
    '',
    [
      [
        'list',
        '',
        [
          ['button', 'Top'],
          ['button', 'Bottom'],
        ],
      ],
      ['button', 'Far'],
    ],
  ]
  const f = frame('m', spec, { visible: new Set([3]) })
  expect(show(f)).toBe('page "" http://x.test/a\n  list\n    button "Top" [ref=1]')
  expect(show(f, { full: true })).toContain('Far')
})

test('reads only controls, or only a part', () => {
  const f = frame('m', [
    'RootWebArea',
    '',
    [
      [
        'form',
        'Sign up',
        [
          ['StaticText', 'text'],
          ['button', 'Send'],
        ],
      ],
      ['button', 'Outside'],
    ],
  ])
  expect(show(f, { interactive: true })).toBe(
    'page "" http://x.test/a\n  button "Send" [ref=1]\n  button "Outside" [ref=2]',
  )
  expect(show(f, { within: { frame: f, node: 2 } })).toBe('form "Sign up"\n  text "text"\n  button "Send" [ref=1]')
})

test('writes the inside of an iframe in its place', () => {
  const child = frame('c', ['RootWebArea', 'Inside', [['button', 'Inner']]], { url: 'http://y.test/in' })
  const f = frame('m', [
    'RootWebArea',
    'Outside',
    [
      ['Iframe', 'Payment'],
      ['button', 'Outer'],
    ],
  ])
  f.frames.set(2, child)
  expect(show(f)).toBe(
    'page "Outside" http://x.test/a\n  iframe "Payment"\n    page "Inside" http://y.test/in\n      button "Inner" [ref=1]\n  button "Outer" [ref=2]',
  )
})

test('over the limit, cuts by line and says that it was truncated', () => {
  const f = frame('m', ['RootWebArea', '', Array.from({ length: 100 }, (_, i): Spec => ['button', `button ${i}`])])
  const r = render(f, { ref: refs(), max: 500 })
  expect(r.truncated).toBe(true)
  expect(r.text.length).toBeLessThan(700)
  expect(r.text.split('\n').at(-1)).toMatch(/^… truncated/)
  expect(r.text.split('\n').at(-2)).toMatch(/\[ref=\d+\]$/)
})

test('finds by role and name, and by text. Names are compared exactly, with only whitespace collapsed', () => {
  const child = frame('c', ['RootWebArea', '', [['button', 'Save']]])
  const f = frame('m', [
    'RootWebArea',
    '',
    [
      ['button', ' Save '],
      ['button', 'Save as'],
      ['Iframe', ''],
      ['button', 'Save', [], { ignored: true }],
      ['paragraph', '', [['StaticText', 'Save']]],
    ],
  ])
  f.frames.set(4, child)
  expect(findRole(f, 'button', 'Save').map((h) => `${h.frame.id}${h.node.backendDOMNodeId}`)).toEqual(['m2', 'c2'])
  expect(findRole(f, 'button').length).toBe(3)
  // For text, picks something clickable if there is any, otherwise the text itself.
  expect(findText(f, 'Save').map((h) => h.node.role!.value)).toEqual(['button', 'button'])
  expect(findText(f, 'Save a')).toEqual([])
})
