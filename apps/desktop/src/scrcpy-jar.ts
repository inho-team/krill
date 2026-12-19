// Android 화면용 scrcpy-server jar 경로. orca-client의 vendor 상대 경로는 묶은 main(out/main.mjs)에서 맞지 않아
// 설치본은 electron-builder extraResources로 자원 폴더에 싣고, 개발 실행은 저장소의 vendor 파일을 쓴다.
import { join } from 'node:path'

export const SCRCPY_JAR_NAME = 'scrcpy-server-v2.4'

/** here는 main.mjs가 있는 폴더(apps/desktop/out/). */
export function scrcpyJarPath(o: { packaged: boolean; resourcesPath: string; here: string }): string {
  return o.packaged
    ? join(o.resourcesPath, 'scrcpy', SCRCPY_JAR_NAME)
    : join(o.here, '../../../packages/orca-client/vendor', SCRCPY_JAR_NAME)
}
