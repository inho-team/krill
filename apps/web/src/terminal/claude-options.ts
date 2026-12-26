import type { AgentModel } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
import { useEffect, useRef, useState } from 'react'

// The choices returned by the host are used only as arguments to one command. Claude's context size suffix is allowed too.
export function terminalModels(models: AgentModel[]) {
  const token = /^[a-z0-9][a-z0-9._:/-]*(?:\[[0-9]+[km]\])?$/i
  return models
    .filter((m) => token.test(m.id))
    .map((m) => ({ ...m, efforts: m.efforts.filter((e) => token.test(e.value)) }))
}

// Claude sometimes moves the cursor instead of writing spaces between words. The confirmation screen opens only when both phrases are present.
export function needsModelConfirmation(output: string) {
  const compact = output
    // oxlint-disable-next-line no-control-regex -- removes the terminal's ANSI control sequences.
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\s/g, '')
    .toLowerCase()
  return compact.includes('switchmodel?') && compact.includes('thisconversationiscachedforthecurrentmodel')
}

export function useClaudeModels(store: PitterStore, hostId: string, worktreeId: string | undefined) {
  const [catalog, setCatalog] = useState<{ hostId: string; worktreeId: string; models: AgentModel[] }>()
  useEffect(() => {
    if (!worktreeId) return
    let active = true
    void store
      .workspaceModels({ hostId, worktreeId }, 'claude')
      .then(terminalModels)
      .catch(() => [])
      .then((models) => {
        if (active) setCatalog({ hostId, worktreeId, models })
      })
    return () => {
      active = false
    }
  }, [store, hostId, worktreeId])
  return catalog && catalog.hostId === hostId && catalog.worktreeId === worktreeId ? catalog.models : undefined
}

// Subscribes right before sending the command. Does not send Enter for the user even if a confirmation screen appears.
export function useModelConfirmation(
  store: PitterStore,
  hostId: string,
  terminalId: string,
  session: string | undefined,
  model: string | undefined,
) {
  const [checking, setChecking] = useState(false)
  const cancel = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => cancel.current?.(), [store, hostId, terminalId, session, model])
  const observeModel = (show: () => void) => {
    cancel.current?.()
    let output = ''
    let accepted = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = () => {
      if (!accepted || !needsModelConfirmation(output)) return
      stop()
      show()
    }
    const off = store.onTerminalMessage((m) => {
      if (m.type !== 'terminal.data' || m.hostId !== hostId || m.terminalId !== terminalId) return
      output = (output + m.data).slice(-16384)
      check()
    })
    const stop = () => {
      clearTimeout(timer)
      off()
      setChecking(false)
      cancel.current = undefined
    }
    cancel.current = stop
    return (ok: boolean) => {
      if (cancel.current !== stop) return
      if (!ok) return stop()
      setChecking(true)
      accepted = true
      timer = setTimeout(stop, 5000)
      check()
    }
  }
  return { checking, observeModel }
}
