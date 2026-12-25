import { Markdown } from './Markdown.js'
import { useDeferredValue } from 'react'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { useI18n } from '../i18n/index.js'
export function ComposerDetails(p: { details: string | undefined }) {
  const { settings } = usePitterSettings()
  return (
    <>
      {' '}
      {settings.nativeChatComposerDetails && p.details && (
        <div
          data-chat-details
          title={p.details}
          style={{
            color: 'var(--muted)',
            fontSize: 12,
            whiteSpace: 'nowrap',
            textOverflow: 'ellipsis',
            overflow: 'hidden',
          }}
        >
          {p.details}
        </div>
      )}
    </>
  )
}
export function DraftPreview({ text }: { text: string }) {
  const { settings } = usePitterSettings()
  const { t } = useI18n()
  const draft = useDeferredValue(text)
  const preview =
    settings.nativeChatComposerMarkdown &&
    text &&
    draft.length <= 24000 &&
    /(?:^|\n)(?:#{1,6} |>|[-*+] |\d+\. )|\*[^*\n]+\*|__[^_]+__|~~[^~]+~~|`|\]\(/.test(draft)
  return (
    <>
      {' '}
      {preview && (
        <div
          role="region"
          aria-label={t('agent.draftPreview')}
          style={{
            overflow: 'auto',
            maxHeight: 'min(18vh,160px)',
            borderBottom: '1px solid var(--line)',
            paddingBottom: 6,
          }}
        >
          <Markdown text={draft} />
        </div>
      )}
    </>
  )
}
