// Orca의 buildProcessBoundaryGround를 따른다. 출처와 MIT 고지는 NOTICE.md에 있다.
// 셸에 문자를 보내지 않고 일반 화면의 기록과 커서 위치를 보존한다.
const kitty = '\x1b[<99u\x1b[=0u'
const mouse = [9, 1000, 1002, 1003, 1006, 1016, 1005, 1015].map((n) => '\x1b[?' + n + 'l').join('')

export function resetInputModes(conpty: boolean) {
  // 양쪽 화면에 따로 남은 Kitty 상태를 지우고 ConPTY의 포커스 보고는 유지한다.
  return (
    '\x1b[?2026l' +
    kitty +
    '\x1b7\x1b[?1049l' +
    mouse +
    (conpty ? '' : '\x1b[?1004l') +
    '\x1b[?2004l\x1b[?1l\x1b[?66l\x1b[?25h\x1b[0 q' +
    kitty +
    '\x1b[>4m\x1b[0m\x1b[?7h\x1b7'
  )
}
