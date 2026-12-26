export type PageKey =
  | 'back'
  | 'forward'
  | 'hardReload'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'devtools'
  // The ones below are received by the Pitter screen.
  | 'find'
  | 'address'
  | 'history'
  | 'pick'

type Pressed = { code: string; meta: boolean; control: boolean; alt: boolean; shift: boolean }

/** Pressed with only ⌘ (Mac) or Ctrl. */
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
  // On some keyboards, + and - are pressed together with Shift.
  const key = MAC.get(code)
  return key === 'zoomIn' || key === 'zoomOut' ? key : undefined
}

/** Pressed with Alt on something other than a Mac. */
function altered(k: Pressed): PageKey | undefined {
  if (k.shift) return k.code === 'KeyN' ? 'pick' : undefined
  if (k.code === 'ArrowLeft') return 'back'
  return k.code === 'ArrowRight' ? 'forward' : undefined
}

/** A shortcut pressed while viewing a page (orca defaults). Those in the menu (⌘R, ⌘W and so on) are received by the menu. */
export function pageKey(k: Pressed, mac: boolean): PageKey | undefined {
  if (!mac && k.alt && !k.control && !k.meta) return altered(k)
  const [main, other] = mac ? [k.meta, k.control] : [k.control, k.meta]
  if (!main || other) return undefined
  if (k.alt) return mac && k.code === 'KeyI' && !k.shift ? 'devtools' : undefined
  if (k.shift) return shifted(k.code, mac)
  return (mac ? MAC : OTHER).get(k.code)
}
