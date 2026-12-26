import type { Terminal } from '@xterm/xterm'

/**
 * Keeps this screen from answering queries about the cursor position, terminal type and colors.
 * The daemon answers for Pitter daemon terminals. If every screen answered too, those answers would enter the shell as input.
 */
export function muteReplies(
  { parser }: { parser: Pick<Terminal['parser'], 'registerCsiHandler' | 'registerDcsHandler' | 'registerOscHandler'> },
  answered: () => boolean,
): void {
  const csi = [
    { final: 'n' }, // DSR
    { prefix: '?', final: 'n' },
    { prefix: '?', final: 'u' }, // Kitty keyboard mode query
    { final: 'c' }, // DA1
    { prefix: '>', final: 'c' }, // DA2
    { intermediates: '$', final: 'p' }, // DECRQM
    { prefix: '?', intermediates: '$', final: 'p' },
  ]
  for (const id of csi) parser.registerCsiHandler(id, answered)
  parser.registerDcsHandler({ intermediates: '$', final: 'q' }, answered) // DECRQSS
  // For colors, blocks only queries and lets changes through.
  for (const code of [4, 10, 11, 12])
    parser.registerOscHandler(code, (data) => answered() && data.split(';').includes('?'))
}
