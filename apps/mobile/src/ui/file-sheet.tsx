import type { BrowserPrompt } from '@pitter/protocol'
import { View } from 'react-native'
import { t } from '../i18n'
import type { PromptAnswer } from '../state/browser'
import { AskSheet } from './ask-sheet'
import { PickedList, UploadFailed, useAttachments } from './attach'
import { Problem } from './knowledge-parts'
import { Button } from './parts'
import { SIZES } from './tokens'
import { useWork } from './use-work'

/** 페이지의 파일 칸에 넣을 사진과 파일을 폰에서 고른다. */
export function FileSheet({
  prompt,
  live,
  host,
  onAnswer,
}: {
  prompt: Extract<BrowserPrompt, { kind: 'file' }>
  /** 이어져 있어 답할 수 있다. 고르는 창이 떠 있는 동안에는 끊긴다. */
  live: boolean
  host: string
  onAnswer(value: PromptAnswer): void
}) {
  const files = useAttachments(!prompt.multiple)
  const up = useWork((e) => (e instanceof UploadFailed ? e.message : t('browser.fail.other')))
  const off = files.busy || up.busy
  return (
    <AskSheet
      title={t('browser.ask.file', { host })}
      onClose={() => onAnswer(false)}
      actions={
        <>
          <Button label={t('browser.ask.cancel')} disabled={up.busy} onPress={() => onAnswer(false)} />
          <Button
            kind="primary"
            label={t('browser.ask.upload')}
            busy={up.busy}
            disabled={!live || files.picked.length === 0}
            onPress={() => up.run(async () => onAnswer(await files.upload()))}
          />
        </>
      }
    >
      <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
        <Button label={t('attach.photos')} disabled={off} onPress={files.addPhotos} />
        <Button label={t('attach.files')} disabled={off} onPress={files.addFiles} />
      </View>
      <PickedList files={files} disabled={up.busy} />
      <Problem>{up.problem}</Problem>
    </AskSheet>
  )
}
