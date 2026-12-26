import type { WorkCard } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'

/** Receives cards only while viewed. undefined before the first arrives. On reconnect, on changes and it starts anew. */
export function useWork(client: PitterClient, on: boolean): WorkCard[] | undefined {
  const [cards, setCards] = useState<WorkCard[]>()
  useEffect(() => {
    if (!on) return
    const off = client.onMessage((m) => m.type === 'work.changed' && setCards(m.cards))
    client.send({ v: 1, type: 'work.watch', on: true })
    return () => {
      off()
      client.send({ v: 1, type: 'work.watch', on: false })
    }
  }, [client, on])
  return cards
}

/** Redraws text that changes as time passes. */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(timer)
  }, [everyMs])
  return now
}
