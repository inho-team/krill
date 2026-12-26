// Path of the video engine (vengine) executable. The installed build carries it in the resources folder via electron-builder extraResources, and
// development runs use the file built by `node packages/video-engine/scripts/build.mjs`. If it is missing, the server reports that video is unavailable.
import { join } from 'node:path'

/** here is the folder with main.mjs (apps/desktop/out/). */
export function videoEnginePath(o: { packaged: boolean; resourcesPath: string; here: string }): string {
  return o.packaged
    ? join(o.resourcesPath, 'video', 'vengine')
    : join(o.here, '../../../packages/video-engine/out/bin/vengine')
}
