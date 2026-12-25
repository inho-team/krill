import type { AgentModel } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
import { useEffect, useRef, useState } from 'react'

// 호스트가 반환한 선택지는 한 명령의 인수로만 쓴다. Claude의 문맥 크기 접미사도 허용한다.
export function terminalModels(models: AgentModel[]) {
  const token = /^[a-z0-9][a-z0-9._:/-]*(?:\[[0-9]+[km]\])?$/i
  return models
    .filter((m) => token.test(m.id))
    .map((m) => ({ ...m, efforts: m.efforts.filter((e) => token.test(e.value)) }))
}

// Claude가 단어 사이에 공백 대신 커서 이동을 쓰기도 한다. 두 문구가 함께 있을 때만 확인 화면을 연다.
export function needsModelConfirmation(output: string) {
  const compact = output
    // oxlint-disable-next-line no-control-regex -- 터미널의 ANSI 제어 시퀀스를 제거한다.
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

// 명령 전송 직전에 구독한다. 확인 화면이 나타나도 사용자를 대신해 Enter를 보내지 않는다.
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
