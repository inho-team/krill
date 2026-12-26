// 자료 하나를 읽는 자식 프로세스의 시작점. 모르는 PDF와 HTML을 앱 본체와 떨어져서 연다.
// 앱 본체는 이 폴더에서 types.ts만 가져온다. 이 파일은 따로 묶는다(apps/desktop/scripts/build.mjs).
import { read } from './read.js'
import type { ReadJob } from './types.js'

/** Electron의 utilityProcess가 주는 통로. 받은 값은 data에 들어 있다. */
type ParentPort = {
  once(event: 'message', cb: (e: { data: unknown }) => void): void
  postMessage(value: unknown): void
}
const port = (process as unknown as { parentPort?: ParentPort }).parentPort

if (port)
  // 앱이 받은 뒤에 이 프로세스를 끝낸다. 여기서 먼저 끝내면 보내던 결과를 잃을 수 있다.
  port.once('message', (e) => void read(e.data as ReadJob).then((result) => port.postMessage(result)))
else {
  // 시험은 Node의 fork로 띄운다.
  process.once('message', (job) => {
    void read(job as ReadJob).then((result) => process.send!(result, () => process.exit()))
  })
  // 앱이 먼저 꺼지면 함께 끝난다.
  process.once('disconnect', () => process.exit())
}
