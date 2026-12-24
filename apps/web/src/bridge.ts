// 0.4.1까지의 원격 앱은 이 화면에 정보를 window.krill로 넘긴다. 다른 모듈보다 먼저 새 이름으로 잇는다.
const old = (window as { krill?: Window['pitter'] }).krill
if (!window.pitter && old) window.pitter = old

// 이름을 바꾸기 전에 저장한 화면 설정(언어, 패널 폭, 배치)을 새 이름으로 한 번 옮긴다.
for (const get of [() => localStorage, () => sessionStorage])
  try {
    const kept = get()
    for (const key of Object.keys(kept)) {
      if (!key.startsWith('krill.')) continue
      const next = `pitter.${key.slice('krill.'.length)}`
      if (kept.getItem(next) === null) kept.setItem(next, kept.getItem(key)!)
      kept.removeItem(key)
    }
  } catch {
    // 저장소를 막은 브라우저. 기본값으로 쓴다.
  }

export {}
