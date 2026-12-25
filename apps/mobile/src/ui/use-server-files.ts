import type { FolderListing } from '@pitter/protocol'
import { router, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { remoteFiles, type RemoteFiles } from '../connection/remote-files'
import { RequestFailed } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { unlock } from '../state/admin'
import { fileFailureText, FilesGate, withFiles } from '../state/server-files'
import type { EditSource } from './file-editor'

export const filesGate = new FilesGate()
export const fileFailure = (e: unknown) => fileFailureText(t, e)

/** 저장한 서버의 파일 요청. 등록이 풀리면 없다. */
export function useRemoteFiles(): RemoteFiles | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? remoteFiles(fetch, c, () => unlock.token()) : undefined), [c])
}

/** 서버에 붙는 화면을 열어 파일용 연결을 만든다. 처음 보일 폴더를 주고, 그만두면 undefined다. */
export const openForFiles = (id: string) =>
  filesGate.open(id, () => router.push({ pathname: '/connect-server', params: { id, files: '1' } }))

export const openFolder = (id: string, path: string) =>
  router.push({ pathname: '/server-files/[id]', params: { id, path } })

/** 연결 목록에서 부른다. 홈 폴더부터 보인다. */
export async function openServerFiles(id: string): Promise<void> {
  const home = await openForFiles(id)
  if (home !== undefined) openFolder(id, home)
}

/** 파일 일 하나. 연결이 닫혀 있으면 다시 붙고 한 번 더 한다. */
export type RunFiles = <T>(work: (files: RemoteFiles) => Promise<T>) => Promise<T>

/** before는 접속 화면을 열기 전에 떠 있는 창을 치우는 일이다. */
export function useRunFiles(id: string, before?: () => Promise<void>): RunFiles | undefined {
  const files = useRemoteFiles()
  const clear = useRef(before)
  useEffect(() => {
    clear.current = before
  })
  return useMemo(
    () =>
      files &&
      ((work) =>
        withFiles(
          () => work(files),
          async (locked) => {
            if (locked) unlock.clear()
            await clear.current?.()
            return openForFiles(id)
          },
        )),
    [files, id],
  )
}

/** 폴더 하나. 화면으로 돌아올 때마다 다시 읽는다. */
export function useFolder(run: RunFiles | undefined, id: string, path: string) {
  const connected = useConnection().phase.kind === 'connected'
  const [state, set] = useState<{ listing?: FolderListing; problem?: string }>({})
  const busy = useRef(false)
  /** 읽지 못했다. 접속을 그만두고 돌아왔을 때 저절로 다시 묻지 않는다. */
  const stuck = useRef(false)
  /** 읽는 동안 또 바뀌었다. */
  const again = useRef(false)
  const reload = useCallback(async () => {
    if (!run) return
    again.current = true
    if (busy.current) return
    busy.current = true
    try {
      while (again.current) {
        again.current = false
        const listing = await run((f) => f.list(id, path))
        stuck.current = false
        set({ listing })
      }
    } catch (e) {
      const problem = fileFailure(e)
      stuck.current = true
      set((s) => ({ ...s, problem }))
    } finally {
      busy.current = false
    }
  }, [run, id, path])
  useFocusEffect(
    useCallback(() => {
      if (connected && !stuck.current) void reload()
    }, [connected, reload]),
  )
  return {
    ...state,
    reload,
    retry: () => {
      set(({ problem: _problem, ...s }) => s)
      void reload()
    },
  }
}

/** 서버의 글 파일을 편집 화면에 잇는다. */
export function useServerText(id: string): EditSource | undefined {
  const run = useRunFiles(id)
  return useMemo(() => {
    if (!run) return undefined
    const failed = (e: unknown) => (e instanceof RequestFailed ? e.failure : undefined)
    return {
      read: async (path, signal) => {
        try {
          const f = await run((x) => x.read(id, path, signal))
          return { path: f.path, content: f.text, truncated: false, size: f.text.length, version: f.hash }
        } catch (e) {
          const why = failed(e)
          if (why !== 'not_text' && why !== 'too_large') throw e
          return { path, content: '', truncated: false, size: 0, why: t(`rf.fail.${why}`) }
        }
      },
      write: async ({ path, content, version, recreate, inPlace }) => {
        if (recreate) {
          await run((x) => x.create(id, path, content))
          return { state: 'saved', version: (await run((x) => x.read(id, path))).hash }
        }
        try {
          const r = await run((x) =>
            x.save(id, { path, text: content, base: version, ...(inPlace ? { inPlace } : {}) }),
          )
          if (r.state === 'saved') return { state: 'saved', version: r.file.hash }
          if (r.state === 'confirm_in_place') return { state: 'conflict', reason: 'in-place' }
          // 앞선 저장의 답만 잃었으면 이미 내 글이다.
          if (r.current.text === content) return { state: 'saved', version: r.current.hash }
          return { state: 'conflict', reason: 'changed' }
        } catch (e) {
          if (failed(e) === 'not_found') return { state: 'conflict', reason: 'missing' }
          throw e
        }
      },
      problem: fileFailure,
      gone: (e) => failed(e) === 'not_found',
    }
  }, [run, id])
}
