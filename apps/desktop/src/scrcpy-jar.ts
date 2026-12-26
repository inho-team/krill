// Path of the scrcpy-server jar for the Android screen. orca-client's relative vendor path is wrong in the bundled main (out/main.mjs), so
// the installed build carries it in the resources folder via electron-builder extraResources, and development runs use the repo's vendor file.
import { join } from 'node:path'

export const SCRCPY_JAR_NAME = 'scrcpy-server-v2.4'

/** here is the folder with main.mjs (apps/desktop/out/). */
export function scrcpyJarPath(o: { packaged: boolean; resourcesPath: string; here: string }): string {
  return o.packaged
    ? join(o.resourcesPath, 'scrcpy', SCRCPY_JAR_NAME)
    : join(o.here, '../../../packages/orca-client/vendor', SCRCPY_JAR_NAME)
}
