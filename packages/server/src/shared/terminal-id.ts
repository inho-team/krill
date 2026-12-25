/** Pitter 데몬이 맡는 터미널의 id 앞머리. */
export const TERMINAL_PREFIX = 'krill:'
/** 서버가 SSH로 직접 연 터미널의 id 앞머리. hostId 자리에도 `ssh:<연결 id>`를 둔다. */
export const SSH_PREFIX = 'ssh:'

export const isDaemonTerminal = (terminalId: string) => terminalId.startsWith(TERMINAL_PREFIX)
export const isSshTerminal = (terminalId: string) => terminalId.startsWith(SSH_PREFIX)
export const isSshHost = (hostId: string) => hostId.startsWith(SSH_PREFIX)
/** orca를 거치지 않고 Pitter가 직접 맡는 터미널. */
export const isPitterTerminal = (terminalId: string) => isDaemonTerminal(terminalId) || isSshTerminal(terminalId)
/** 앞머리를 뗀 id. */
export const bareTerminalId = (terminalId: string) =>
  terminalId.slice((isSshTerminal(terminalId) ? SSH_PREFIX : TERMINAL_PREFIX).length)
