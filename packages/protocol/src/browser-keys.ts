export type PageKey =
  | 'back'
  | 'forward'
  | 'hardReload'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'devtools'
  // 아래는 Pitter 화면이 받는다.
  | 'find'
  | 'address'
  | 'history'
  | 'pick'

type Pressed = { code: string; meta: boolean; control: boolean; alt: boolean; shift: boolean }

/** ⌘(맥)이나 Ctrl만 누른 것. */
const plain: [string, PageKey][] = [
  ['Equal', 'zoomIn'],
  ['NumpadAdd', 'zoomIn'],
  ['Minus', 'zoomOut'],
  ['NumpadSubtract', 'zoomOut'],
  ['Digit0', 'zoomReset'],
  ['Numpad0', 'zoomReset'],
  ['KeyF', 'find'],
  ['KeyL', 'address'],
]
const MAC = new Map<string, PageKey>([
  ...plain,
  ['BracketLeft', 'back'],
  ['BracketRight', 'forward'],
  ['KeyY', 'history'],
])
const OTHER = new Map<string, PageKey>([...plain, ['KeyH', 'history']])

function shifted(code: string, mac: boolean): PageKey | undefined {
  if (code === 'KeyR') return 'hardReload'
  if (mac && code === 'KeyC') return 'pick'
  // 자판에 따라 +와 -는 Shift를 함께 누른다.
  const key = MAC.get(code)
  return key === 'zoomIn' || key === 'zoomOut' ? key : undefined
}

/** 맥이 아닌 곳에서 Alt로 누른 것. */
function altered(k: Pressed): PageKey | undefined {
  if (k.shift) return k.code === 'KeyN' ? 'pick' : undefined
  if (k.code === 'ArrowLeft') return 'back'
  return k.code === 'ArrowRight' ? 'forward' : undefined
}

/** 페이지를 보며 누른 단축키(orca의 기본값). 메뉴에 있는 것(⌘R, ⌘W 등)은 메뉴가 받는다. */
export function pageKey(k: Pressed, mac: boolean): PageKey | undefined {
  if (!mac && k.alt && !k.control && !k.meta) return altered(k)
  const [main, other] = mac ? [k.meta, k.control] : [k.control, k.meta]
  if (!main || other) return undefined
  if (k.alt) return mac && k.code === 'KeyI' && !k.shift ? 'devtools' : undefined
  if (k.shift) return shifted(k.code, mac)
  return (mac ? MAC : OTHER).get(k.code)
}
