/** The first characters of a terminal id tell its origin (same as the server's shared/terminal-id.ts). */
const DAEMON = 'krill:'
const SSH = 'ssh:'

/** A terminal started by the Pitter daemon. */
export const isDaemonTerminal = (terminalId: string) => terminalId.startsWith(DAEMON)
/** A terminal attached to a saved server. */
export const isSshTerminal = (terminalId: string) => terminalId.startsWith(SSH)
export const isSshHost = (hostId: string) => hostId.startsWith(SSH)
/** A terminal that supports orca-only features (names, quick commands, chat). */
export const isOrcaTerminal = (terminalId: string) => !isDaemonTerminal(terminalId) && !isSshTerminal(terminalId)

export const sshHostOf = (connectionId: string) => SSH + connectionId
export const connectionIdOf = (hostId: string) => hostId.slice(SSH.length)
