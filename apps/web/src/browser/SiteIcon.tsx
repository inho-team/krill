import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { GlobeIcon } from '../theme/icons.js'

/** Site icon. A globe if absent or not received. */
export function SiteIcon({ api, url, size }: { api: PitterClient['browser']; url: string | undefined; size: number }) {
  const [got, setGot] = useState<{ url: string; src: string | undefined }>()
  const inline = url?.startsWith('data:')
  useEffect(() => {
    if (!url || inline) return
    let off = false
    void api.icon(url).then((src) => !off && setGot({ url, src }))
    return () => {
      off = true
    }
  }, [api, url, inline])
  const src = inline ? url : got?.url === url ? got?.src : undefined
  const [broken, setBroken] = useState<string>()
  if (!src || broken === src) return <GlobeIcon size={size} />
  return (
    <img
      alt=""
      src={src}
      width={size}
      height={size}
      draggable={false}
      onError={() => setBroken(src)}
      style={{ flex: 'none', borderRadius: 3, objectFit: 'contain' }}
    />
  )
}
