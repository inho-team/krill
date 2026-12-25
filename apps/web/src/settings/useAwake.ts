import { useEffect, useState } from 'react'
import type { AwakeState, AwakeSetting } from '../api/client.js'

const changed = 'pitter:awake-changed'
export function useAwake(open: boolean) {
  const api = window.pitter?.caffeinate
  const [state, show] = useState<AwakeState>()
  const [failed, fail] = useState(false)
  const [busy, wait] = useState(false)
  useEffect(() => {
    if (!api) return
    let live = true
    let revision = 0
    function apply(value: AwakeState) {
      if (live) {
        show(value)
        fail(false)
      }
    }
    function receive(e: Event) {
      revision++
      apply((e as CustomEvent<AwakeState>).detail)
    }
    async function read() {
      const id = ++revision
      try {
        const value = await api!.get()
        if (id === revision) apply(value)
      } catch {
        if (live && id === revision) fail(true)
      }
    }
    window.addEventListener(changed, receive)
    void read()
    const timer = setInterval(read, open ? 2000 : 15000)
    return () => {
      live = false
      window.removeEventListener(changed, receive)
      clearInterval(timer)
    }
  }, [api, open])
  async function update(value: AwakeSetting) {
    if (!api || busy) return
    wait(true)
    try {
      const saved = await api.set(value)
      if (saved.mode !== value.mode || saved.screen !== value.screen) throw Error()
      window.dispatchEvent(new CustomEvent(changed, { detail: saved }))
    } catch (e) {
      fail(true)
      throw e
    } finally {
      wait(false)
    }
  }
  return { state, busy, failed, update }
}
