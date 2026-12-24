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

/** 페이지를 보며 누른 단축키(orca의 기본값). 메뉴에 있는 것(⌘R, ⌘W 등)은 메뉴가 받는다. */
export function pageKey(
  k: { code: string; meta: boolean; control: boolean; alt: boolean; shift: boolean },
  mac: boolean,
): PageKey | undefined {
  if (!mac && k.alt && k.shift && !k.control && !k.meta) return k.code === 'KeyN' ? 'pick' : undefined
  if (!mac && k.alt && !k.control && !k.meta && !k.shift)
    return k.code === 'ArrowLeft' ? 'back' : k.code === 'ArrowRight' ? 'forward' : undefined
  if (mac ? !k.meta || k.control : !k.control || k.meta) return undefined
  if (k.alt) return mac && k.code === 'KeyI' && !k.shift ? 'devtools' : undefined
  if (k.code === 'Equal' || k.code === 'NumpadAdd') return 'zoomIn'
  if (k.code === 'Minus' || k.code === 'NumpadSubtract') return 'zoomOut'
  if (k.shift) return k.code === 'KeyR' ? 'hardReload' : mac && k.code === 'KeyC' ? 'pick' : undefined
  if (k.code === 'Digit0' || k.code === 'Numpad0') return 'zoomReset'
  if (mac && k.code === 'BracketLeft') return 'back'
  if (mac && k.code === 'BracketRight') return 'forward'
  if (k.code === 'KeyF') return 'find'
  if (k.code === 'KeyL') return 'address'
  return k.code === (mac ? 'KeyY' : 'KeyH') ? 'history' : undefined
}
