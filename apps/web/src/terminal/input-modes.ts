// Follows Orca's buildProcessBoundaryGround. The source and MIT notice are in NOTICE.md.
// Preserves the normal screen's history and cursor position without sending characters to the shell.
const kitty = '\x1b[<99u\x1b[=0u'
const mouse = [9, 1000, 1002, 1003, 1006, 1016, 1005, 1015].map((n) => '\x1b[?' + n + 'l').join('')

export function resetInputModes(conpty: boolean) {
  // Clears the Kitty state left separately on both screens and keeps ConPTY's focus reporting.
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
