// 0.4.1까지의 원격 앱은 이 화면에 정보를 window.krill로 넘긴다. 다른 모듈보다 먼저 새 이름으로 잇는다.
const old = (window as { krill?: Window['pitter'] }).krill
if (!window.pitter && old) window.pitter = old

export {}
