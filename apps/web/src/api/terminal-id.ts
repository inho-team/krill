/** 터미널 id의 앞 글자가 출처를 알린다(서버의 shared/terminal-id.ts와 같다). */
const DAEMON = 'krill:'
const SSH = 'ssh:'

/** Pitter 데몬이 띄운 터미널. */
export const isDaemonTerminal = (terminalId: string) => terminalId.startsWith(DAEMON)
/** 저장한 서버에 붙은 터미널. */
export const isSshTerminal = (terminalId: string) => terminalId.startsWith(SSH)
export const isSshHost = (hostId: string) => hostId.startsWith(SSH)
/** orca에만 있는 기능(이름, 빠른 명령, 채팅)을 쓸 수 있는 터미널. */
export const isOrcaTerminal = (terminalId: string) => !isDaemonTerminal(terminalId) && !isSshTerminal(terminalId)

export const sshHostOf = (connectionId: string) => SSH + connectionId
export const connectionIdOf = (hostId: string) => hostId.slice(SSH.length)
