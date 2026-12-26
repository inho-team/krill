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

/** File requests for a saved server. Absent if the registration was removed. */
export function useRemoteFiles(): RemoteFiles | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? remoteFiles(fetch, c, () => unlock.token()) : undefined), [c])
}

/** Opens the screen that connects to the server and makes a connection for files. Returns the first folder to show, or undefined if cancelled. */
export const openForFiles = (id: string) =>
  filesGate.open(id, () => router.push({ pathname: '/connect-server', params: { id, files: '1' } }))

export const openFolder = (id: string, path: string) =>
  router.push({ pathname: '/server-files/[id]', params: { id, path } })

/** Called from the connection list. Starts at the home folder. */
export async function openServerFiles(id: string): Promise<void> {
  const home = await openForFiles(id)
  if (home !== undefined) openFolder(id, home)
}

/** One file operation. If the connection is closed, reconnects and tries once more. */
export type RunFiles = <T>(work: (files: RemoteFiles) => Promise<T>) => Promise<T>

/** before clears any open dialog before the connect screen opens. */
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

/** One folder. Read again each time the screen comes back. */
export function useFolder(run: RunFiles | undefined, id: string, path: string) {
  const connected = useConnection().phase.kind === 'connected'
  const [state, set] = useState<{ listing?: FolderListing; problem?: string }>({})
  const busy = useRef(false)
  /** Could not read. It does not ask again by itself when returning after cancelling the connection. */
  const stuck = useRef(false)
  /** It changed again while reading. */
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

/** Connects a text file on a server to the edit screen. */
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
          // If only the reply to the earlier save was lost, it is already my text.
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
