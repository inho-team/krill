import { useState } from 'react'
import { Notices } from '../chrome/Notices.js'
import { useI18n } from '../i18n/index.js'
const samples = ['devInfo', 'devSuccess', 'devError', 'devAction', 'devDelete', 'devBehind'] as const
type Sample = (typeof samples)[number]

export function DevTools() {
  const { t } = useI18n()
  const [sample, setSample] = useState<Sample>()
  const [result, setResult] = useState('')
  function choose(value: string) {
    setResult(value)
    setSample(undefined)
  }
  return (
    <section className="prefs-group">
      <h3 className="settings-caption">{t('settings.testNotices')}</h3>
      <p>{t('settings.testNoticeHint')}</p>
      <div className="notice-samples">
        {samples.map((id) => (
          <button
            key={id}
            onClick={() => {
              setResult('')
              setSample(id)
            }}
          >
            {t(`settings.${id}`)}
          </button>
        ))}
      </div>
      {result && <p role="status">{result}</p>}
      {sample && (
        <Notices
          notices={[
            {
              id: sample,
              message: t(`settings.${sample}Text`),
              tone:
                sample === 'devSuccess'
                  ? 'success'
                  : sample === 'devError' || sample === 'devDelete'
                    ? 'error'
                    : 'info',
            },
          ]}
          onDismiss={() => setSample(undefined)}
          actions={
            sample === 'devAction' || sample === 'devBehind' ? (
              <div className="notice-samples">
                <button onClick={() => choose(t('settings.devCancel'))}>{t('settings.devCancel')}</button>
                <button onClick={() => choose(t('settings.devApply'))}>{t('settings.devApply')}</button>
              </div>
            ) : null
          }
        />
      )}
    </section>
  )
}
