import { join } from 'node:path'
import * as z from 'zod'
import { read, save } from '../clients.js'
import type { ScreenPermission } from './hub.js'

const Setting = z.object({ enabled: z.boolean() })
const Permission = z.object({ screen: z.boolean(), input: z.boolean() })

/**
 * The screen module's on/off state and the last checked permissions.
 * The `screen` command runs in a separate process, so it talks to the running daemon through a file.
 */
export class ScreenSetting {
  private readonly file: string
  private readonly statusFile: string
  private broken = false

  constructor(
    dir: string,
    private readonly log: (line: string) => void = console.error,
  ) {
    this.file = join(dir, 'screen.json')
    this.statusFile = join(dir, 'screen-status.json')
  }

  /** Another process may have changed it, so always look at the file. If it cannot be read, it is off. */
  get(): boolean {
    try {
      const on = read(this.file, Setting)?.enabled ?? false
      this.broken = false
      return on
    } catch {
      // Checked every second, so log only once.
      if (!this.broken) this.log('Could not read screen.json, keeping the screen off')
      this.broken = true
      return false
    }
  }

  set(on: boolean): void {
    save(this.file, { enabled: on })
  }

  /** The permissions last reported by the screen app. Absent if never checked or unreadable. */
  permission(): ScreenPermission | undefined {
    try {
      return read(this.statusFile, Permission)
    } catch {
      return undefined
    }
  }

  setPermission(permission: ScreenPermission): void {
    save(this.statusFile, permission)
  }
}
