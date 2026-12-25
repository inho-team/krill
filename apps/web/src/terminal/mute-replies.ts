import type { Terminal } from '@xterm/xterm'

/**
 * 커서 위치·단말 종류·색을 묻는 질의에 이 화면이 답하지 않게 한다.
 * Pitter 데몬 터미널은 데몬이 답한다. 화면마다 또 답하면 그 답이 셸에 입력으로 들어간다.
 */
export function muteReplies(
  { parser }: { parser: Pick<Terminal['parser'], 'registerCsiHandler' | 'registerDcsHandler' | 'registerOscHandler'> },
  answered: () => boolean,
): void {
  const csi = [
    { final: 'n' }, // DSR
    { prefix: '?', final: 'n' },
    { prefix: '?', final: 'u' }, // Kitty 키보드 모드 질의
    { final: 'c' }, // DA1
    { prefix: '>', final: 'c' }, // DA2
    { intermediates: '$', final: 'p' }, // DECRQM
    { prefix: '?', intermediates: '$', final: 'p' },
  ]
  for (const id of csi) parser.registerCsiHandler(id, answered)
  parser.registerDcsHandler({ intermediates: '$', final: 'q' }, answered) // DECRQSS
  // 색은 묻는 것만 막고 바꾸는 것은 통과시킨다.
  for (const code of [4, 10, 11, 12])
    parser.registerOscHandler(code, (data) => answered() && data.split(';').includes('?'))
}
