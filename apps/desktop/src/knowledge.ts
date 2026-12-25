// 지식의 자료 읽기와 색인 묶음의 경로. 자식 프로세스와 작업 스레드가 여는 파일이라 asar 밖(Resources/knowledge)에 둔다.
// 개발 실행은 scripts/build.mjs가 만든 파일을 쓴다. 파일이 없으면 서버가 지식 기능을 쓸 수 없다고 알린다.
import { join } from 'node:path'

/** here는 main.mjs가 있는 폴더(apps/desktop/out/). */
export function knowledgeFiles(o: { packaged: boolean; resourcesPath: string; here: string }) {
  const dir = join(o.packaged ? o.resourcesPath : o.here, 'knowledge')
  return { reader: join(dir, 'reader.mjs'), indexWorker: join(dir, 'index-worker.mjs') }
}
