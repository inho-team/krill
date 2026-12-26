import type { MailAccount, MailBody, MailRow, MailSearchResult } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { ApiFailure } from '../api/client.js'
import type { MailClient } from '../api/mail.js'
import { reasonOf, type Reason } from './reason.js'

type List = {
  /** unavailable: this server has no mail, as on a paired phone. */
  state: 'loading' | 'ready' | 'failed' | 'unavailable'
  accounts: MailAccount[]
  rows: MailRow[]
  next?: string | undefined
}
type Found = { for: string; result?: MailSearchResult; failed?: Reason }

/** The joined list or a search. Late answers never replace what was asked for afterwards. */
export function useMail(client: MailClient, news: number, active: boolean) {
  const [account, setAccount] = useState<string>()
  const [text, setText] = useState('')
  const [list, setList] = useState<List>({ state: 'loading', accounts: [], rows: [] })
  const [found, setFound] = useState<Found>()
  const [turn, setTurn] = useState(0)
  const count = useRef(0)
  const adding = useRef('')
  useEffect(() => {
    count.current = list.rows.length
  })

  // Reads as many rows as are already shown, so a change does not throw the reader back to the top.
  useEffect(() => {
    if (!active) return
    let stale = false
    const read = async () => {
      let page = await client.page({ account })
      const rows = page.rows
      while (page.next && rows.length < count.current && !stale) {
        page = await client.page({ account, before: page.next })
        rows.push(...page.rows)
      }
      if (!stale) setList({ state: 'ready', accounts: page.accounts, rows, next: page.next })
    }
    read().catch((e: unknown) => {
      if (stale) return
      const gone = e instanceof ApiFailure && e.error.code === 'not_found'
      // The chosen account was removed. Show all of them.
      if (gone && account) return setAccount(undefined)
      setList((l) => ({ ...l, state: isMissing(e) ? 'unavailable' : 'failed' }))
    })
    return () => void (stale = true)
  }, [client, account, news, active, turn])

  const asked = text && `${account ?? ''} ${text}`
  useEffect(() => {
    if (!text) return
    let stale = false
    client.search(text, account).then(
      (result) => stale || setFound({ for: asked, result }),
      (e: unknown) => stale || setFound({ for: asked, failed: reasonOf(e) }),
    )
    return () => void (stale = true)
  }, [client, account, text, asked, turn])

  const search = text ? (found?.for === asked ? found : { for: asked }) : undefined
  return {
    ...list,
    account,
    text,
    search,
    rows: search ? (search.result?.rows ?? []) : list.rows,
    choose: (id: string | undefined) => {
      if (id === account) return
      count.current = 0
      setList((l) => ({ ...l, rows: [], next: undefined, state: 'loading' }))
      setAccount(id)
    },
    find: setText,
    retry: () => {
      setFound(undefined)
      setTurn((n) => n + 1)
    },
    more: () => {
      const { next } = list
      const at = `${account ?? ''} ${next}`
      if (search || !next || adding.current === at) return
      adding.current = at
      client
        .page({ account, before: next })
        .then((page) =>
          // Reading again meanwhile moved the end. The list asks once more from the new one.
          setList((l) =>
            l.next === next ? { ...l, accounts: page.accounts, rows: [...l.rows, ...page.rows], next: page.next } : l,
          ),
        )
        .catch(() => {})
        .finally(() => void (adding.current = ''))
    },
  }
}

/** A server without mail has no such address at all, so its answer is not one of the mail errors. */
const isMissing = (e: unknown) => e instanceof SyntaxError || (e instanceof ApiFailure && e.error.code === 'not_found')

/** The opened message. Remote images are asked for per message and forgotten when another one opens. */
export function useMessage(client: MailClient, id: string | undefined) {
  const [images, setImages] = useState<string>()
  const [turn, setTurn] = useState(0)
  const [read, setRead] = useState<{ for: string; body?: MailBody; failed?: Reason }>()
  const shown = images === id
  useEffect(() => {
    if (!id) return
    let stale = false
    client.open(id, shown).then(
      (body) => stale || setRead({ for: id, body }),
      (e: unknown) => stale || setRead({ for: id, failed: reasonOf(e) }),
    )
    return () => void (stale = true)
  }, [client, id, shown, turn])
  const mine = read && read.for === id ? read : undefined
  return {
    body: mine?.body,
    failed: mine?.failed,
    images: shown,
    showImages: () => setImages(id),
    retry: () => {
      setRead(undefined)
      setTurn((n) => n + 1)
    },
  }
}
