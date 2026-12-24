import { ProjectIcon } from '@pitter/protocol'
import { orca } from './orca-runtime.js'
export function projectIcon(raw: unknown) {
  const parsed = ProjectIcon.safeParse(orca.sanitizeRepoIcon(raw))
  return parsed.success ? parsed.data : null
}
