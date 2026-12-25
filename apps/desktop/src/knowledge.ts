// 지식의 자료 읽기 묶음 경로. 자식 프로세스가 여는 파일이라 asar 밖(Resources/knowledge)에 둔다.
// 개발 실행은 scripts/build.mjs가 만든 파일을 쓴다. 파일이 없으면 서버가 자료를 읽을 수 없다고 알린다.
import { join } from 'node:path'

/** here는 main.mjs가 있는 폴더(apps/desktop/out/). */
export function knowledgeReaderPath(o: { packaged: boolean; resourcesPath: string; here: string }): string {
  return join(o.packaged ? o.resourcesPath : o.here, 'knowledge', 'reader.mjs')
}
