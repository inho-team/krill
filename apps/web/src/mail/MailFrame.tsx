import { useMemo } from 'react'
import { MAIL_SANDBOX, mailDocument } from './document.js'

/** The isolated frame of a message. Its height cannot be measured without scripts, so it fills the space and scrolls. */
export function MailFrame({ html, images, title }: { html: string; images: boolean; title: string }) {
  const doc = useMemo(() => mailDocument(html, images), [html, images])
  return (
    <iframe
      // The security policy is read once per document, so the frame is made again with it.
      key={images ? 'images' : 'plain'}
      className="mail-frame"
      title={title}
      sandbox={MAIL_SANDBOX}
      referrerPolicy="no-referrer"
      srcDoc={doc}
    />
  )
}
