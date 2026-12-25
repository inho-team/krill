// 자료 하나를 읽는 자식 프로세스의 시작점. 모르는 PDF와 HTML을 앱 본체와 떨어져서 연다.
// 앱 본체는 이 폴더에서 types.ts만 가져온다. 이 파일은 따로 묶는다(apps/desktop/scripts/build.mjs).
import { read } from './read.js'
import type { ReadJob } from './types.js'

process.once('message', (job) => {
  void read(job as ReadJob).then((result) => process.send!(result, () => process.exit()))
})
// 앱이 먼저 꺼지면 함께 끝난다.
process.once('disconnect', () => process.exit())
