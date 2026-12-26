// 지식의 자료 읽기와 색인 묶음의 경로. 둘 다 asar 안에 있어, 바꿔 끼우면 앱의 무결성 검사에 걸린다.
// scripts/build.mjs가 만든다. 파일이 없으면 서버가 지식 기능을 쓸 수 없다고 알린다.
import { join } from 'node:path'

/** here는 main.mjs가 있는 폴더(apps/desktop/out/). */
export function knowledgeFiles(here: string) {
  const dir = join(here, 'knowledge')
  return { reader: join(dir, 'reader.mjs'), indexWorker: join(dir, 'index-worker.mjs') }
}
