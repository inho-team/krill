// Remote apps up to 0.4.1 pass information to this screen through window.krill. Links it to the new name before any other module.
const old = (window as { krill?: Window['pitter'] }).krill
if (!window.pitter && old) window.pitter = old

// Moves the screen settings saved before the rename (language, panel widths, layout) to the new names once.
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
    // A browser with storage blocked. Uses defaults.
  }

export {}
