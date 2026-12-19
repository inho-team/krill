import { expect, test } from 'vitest'
import { findRole, findText, render, type AxNode, type FrameInput } from '../src/tree.js'

type Spec = [
  role: string,
  name: string,
  kids?: Spec[],
  extra?: { value?: string; props?: Record<string, unknown>; ignored?: boolean },
]
/** 짧게 적은 트리를 CDP 모양으로 바꾼다. DOM 번호는 앞에서부터 1, 2, 3. */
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

test('역할, 이름, 값, 상태를 들여쓴 글로 만들고 겹치는 글자와 빈 묶음을 줄인다', () => {
  const f = frame('m', [
    'RootWebArea',
    '설정',
    [
      ['heading', '내 정보', [['StaticText', '내 정보', [['InlineTextBox', '내 정보']]]], { props: { level: 2 } }],
      ['generic', '', [['generic', '', [['StaticText', '안내  글']]]]],
      ['generic', '', []],
      ['textbox', '이름', [['StaticText', 'krill']], { value: 'krill', props: { focusable: true, required: true } }],
      ['checkbox', '동의', [], { props: { focusable: true, checked: 'true' } }],
      ['button', '저장', [['StaticText', '저장']], { props: { focusable: true, disabled: true } }],
      ['link', '도움말', [['StaticText', '도움말']], { props: { focusable: true, url: 'http://x.test/help?q=1' } }],
      ['list', '', [['listitem', '', [['StaticText', '하나']]]]],
      ['generic', '눌러 보기', [], { props: { focusable: true } }],
    ],
  ])
  expect(show(f)).toBe(
    [
      'page "설정" http://x.test/a',
      '  heading "내 정보" level=2',
      '  text "안내 글"',
      '  textbox "이름" value="krill" required [ref=1]',
      '  checkbox "동의" checked [ref=2]',
      '  button "저장" disabled [ref=3]',
      '  link "도움말" url=/help?q=1 [ref=4]',
      '  list',
      '    listitem',
      '      text "하나"',
      '  generic "눌러 보기" [ref=5]',
    ].join('\n'),
  )
})

test('두 번 읽으면 글과 번호가 같다', () => {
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

test('비밀번호 칸의 값과 안쪽 글자를 가린다', () => {
  const f = frame('m', ['RootWebArea', '', [['textbox', '암호', [['StaticText', 'hunter2']], { value: 'hunter2' }]]])
  f.passwords.add(2)
  const text = show(f)
  expect(text).not.toContain('hunter2')
  expect(text).toContain('textbox "암호" value=(가림)')
})

test('보이는 영역만 읽되, 보이는 것을 품은 묶음은 남긴다', () => {
  const spec: Spec = [
    'RootWebArea',
    '',
    [
      [
        'list',
        '',
        [
          ['button', '위'],
          ['button', '아래'],
        ],
      ],
      ['button', '먼 곳'],
    ],
  ]
  const f = frame('m', spec, { visible: new Set([3]) })
  expect(show(f)).toBe('page "" http://x.test/a\n  list\n    button "위" [ref=1]')
  expect(show(f, { full: true })).toContain('먼 곳')
})

test('조작 요소만, 일부만 읽는다', () => {
  const f = frame('m', [
    'RootWebArea',
    '',
    [
      [
        'form',
        '가입',
        [
          ['StaticText', '글'],
          ['button', '보내기'],
        ],
      ],
      ['button', '밖'],
    ],
  ])
  expect(show(f, { interactive: true })).toBe(
    'page "" http://x.test/a\n  button "보내기" [ref=1]\n  button "밖" [ref=2]',
  )
  expect(show(f, { within: { frame: f, node: 2 } })).toBe('form "가입"\n  text "글"\n  button "보내기" [ref=1]')
})

test('iframe 안을 그 자리에 이어 쓴다', () => {
  const child = frame('c', ['RootWebArea', '안', [['button', '안쪽']]], { url: 'http://y.test/in' })
  const f = frame('m', [
    'RootWebArea',
    '밖',
    [
      ['Iframe', '결제'],
      ['button', '바깥'],
    ],
  ])
  f.frames.set(2, child)
  expect(show(f)).toBe(
    'page "밖" http://x.test/a\n  iframe "결제"\n    page "안" http://y.test/in\n      button "안쪽" [ref=1]\n  button "바깥" [ref=2]',
  )
})

test('상한을 넘으면 줄 단위로 자르고 잘렸다고 적는다', () => {
  const f = frame('m', ['RootWebArea', '', Array.from({ length: 100 }, (_, i): Spec => ['button', `버튼 ${i}`])])
  const r = render(f, { ref: refs(), max: 500 })
  expect(r.truncated).toBe(true)
  expect(r.text.length).toBeLessThan(700)
  expect(r.text.split('\n').at(-1)).toMatch(/^… 잘렸다/)
  expect(r.text.split('\n').at(-2)).toMatch(/\[ref=\d+\]$/)
})

test('역할과 이름, 글자로 찾는다. 이름은 공백만 줄여 정확히 비교한다', () => {
  const child = frame('c', ['RootWebArea', '', [['button', '저장']]])
  const f = frame('m', [
    'RootWebArea',
    '',
    [
      ['button', ' 저장 '],
      ['button', '저장하기'],
      ['Iframe', ''],
      ['button', '저장', [], { ignored: true }],
      ['paragraph', '', [['StaticText', '저장']]],
    ],
  ])
  f.frames.set(4, child)
  expect(findRole(f, 'button', '저장').map((h) => `${h.frame.id}${h.node.backendDOMNodeId}`)).toEqual(['m2', 'c2'])
  expect(findRole(f, 'button').length).toBe(3)
  // 글자는 누를 수 있는 것이 있으면 그것을, 없으면 글자 자체를 고른다.
  expect(findText(f, '저장').map((h) => h.node.role!.value)).toEqual(['button', 'button'])
  expect(findText(f, '저장하')).toEqual([])
})
