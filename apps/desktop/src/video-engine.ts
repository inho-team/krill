// 영상 엔진(vengine) 실행 파일 경로. 설치본은 electron-builder extraResources로 자원 폴더에 싣고,
// 개발 실행은 `node packages/video-engine/scripts/build.mjs`가 만든 파일을 쓴다. 파일이 없으면 서버가 영상 기능이 없다고 알린다.
import { join } from 'node:path'

/** here는 main.mjs가 있는 폴더(apps/desktop/out/). */
export function videoEnginePath(o: { packaged: boolean; resourcesPath: string; here: string }): string {
  return o.packaged
    ? join(o.resourcesPath, 'video', 'vengine')
    : join(o.here, '../../../packages/video-engine/out/bin/vengine')
}
