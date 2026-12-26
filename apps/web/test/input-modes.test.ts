import { Terminal } from '@xterm/headless'
import { expect, test } from 'vitest'
import { resetInputModes } from '../src/terminal/input-modes.js'

test.each([true, false])(
  'terminal reset keeps the shell history and keeps focus reporting only on ConPTY (ConPTY=%s)',
  async (conpty) => {
    const term = new Terminal({ allowProposedApi: true })
    const write = (s: string) => new Promise<void>((resolve) => term.write(s, resolve))
    const sent: string[] = []
    term.onData((s) => sent.push(s))
    try {
      await write('shell> \x1b[?1049h\x1b[?1h\x1b[?66h\x1b[?1004h\x1b[?2004h\x1b[?1003h\x1b[?7l\x1b[?2026h')
      expect(term.buffer.active.type).toBe('alternate')
      expect(term.modes).toMatchObject({
        applicationCursorKeysMode: true,
        sendFocusMode: true,
        bracketedPasteMode: true,
        mouseTrackingMode: 'any',
      })
      await write(resetInputModes(conpty))
      expect(term.buffer.active.type).toBe('normal')
      expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe('shell> ')
      expect(term.buffer.active.cursorX).toBe(7)
      expect(term.modes).toMatchObject({
        sendFocusMode: conpty,
        applicationCursorKeysMode: false,
        applicationKeypadMode: false,
        bracketedPasteMode: false,
        mouseTrackingMode: 'none',
        wraparoundMode: true,
        synchronizedOutputMode: false,
      })
      expect(sent).toEqual([])
    } finally {
      term.dispose()
    }
  },
)
