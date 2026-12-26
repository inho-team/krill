import { LookupError } from '../shared/errors.js'

export type At = { hostId: string; host: string }

/** The device that called the command. The server decides it from the token, not from values the command sent. */
export type CliCaller = {
  /** The calling device. undefined if this computer is not connected to Pitter. */
  hostId: string | undefined
  /** This is the computer Pitter runs on. */
  local: boolean
  /** Can also start, stop and close agents and use terminals and app control on other devices. */
  everywhere: boolean
}

/** Commands that run something or view terminals work only on the caller's own device unless it was allowed more. Checked before calling orca. */
export function allow(caller: CliCaller, at: At): void {
  if (caller.local || caller.everywhere || at.hostId === caller.hostId) return
  throw new LookupError(
    403,
    `${at.host}: from this device you can start, stop and close agents and use terminals and app control only on the device itself. The user can allow more in Pitter settings.`,
  )
}
