// 시작점. 키체인 이름은 프로세스마다 하나라서, 옛 이름의 키로 여는 일은 이 앱을 한 번 더 띄워 맡긴다.
import { OPEN_OLD } from './old-key.js'

if (process.env[OPEN_OLD]) await (await import('./open-old.js')).openOld(process.env[OPEN_OLD])
else await import('./main.js')
