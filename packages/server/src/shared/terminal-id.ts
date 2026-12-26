/** Id prefix of terminals run by the Pitter daemon. */
export const TERMINAL_PREFIX = 'krill:'
/** Id prefix of terminals the server opened directly over SSH. hostId also holds `ssh:<connection id>`. */
export const SSH_PREFIX = 'ssh:'

export const isDaemonTerminal = (terminalId: string) => terminalId.startsWith(TERMINAL_PREFIX)
export const isSshTerminal = (terminalId: string) => terminalId.startsWith(SSH_PREFIX)
export const isSshHost = (hostId: string) => hostId.startsWith(SSH_PREFIX)
/** A terminal Pitter runs directly, without orca. */
export const isPitterTerminal = (terminalId: string) => isDaemonTerminal(terminalId) || isSshTerminal(terminalId)
/** The id without its prefix. */
export const bareTerminalId = (terminalId: string) =>
  terminalId.slice((isSshTerminal(terminalId) ? SSH_PREFIX : TERMINAL_PREFIX).length)
