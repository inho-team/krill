import { useState } from 'react'
import type { HostSummary } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'

// 원본 응답에는 이름, 경로, 오류 메시지 등이 있다. 진단에는 정해진 개수만 포함한다.
export function diagnosticSnapshot(hosts: HostSummary[], version: string) {
  const count = (state: HostSummary['state']) => hosts.filter((h) => h.state === state).length
  return JSON.stringify(
    {
      format: 1,
      pitter: /^v?\d+\.\d+\.\d+$/.test(version) ? version : 'development',
      connections: {
        connected: count('connected'),
        connecting: count('connecting'),
        disconnected: count('disconnected'),
      },
      daemons: {
        connected: hosts.filter((h) => h.daemon?.state === 'connected').length,
        disconnected: hosts.filter((h) => h.daemon?.state === 'disconnected').length,
      },
      unverified: hosts.filter((h) => h.verified === false).length,
    },
    null,
    2,
  )
}
export function Privacy({ hosts, version }: { hosts: HostSummary[]; version: string }) {
  const { t } = useI18n()
  const [preview, setPreview] = useState('')
  return (
    <>
      <section className="prefs-group">
        <h3 className="settings-caption">{t('settings.telemetry')}</h3>
        <p>{t('settings.telemetryScope')}</p>
      </section>
      <section className="prefs-group">
        <div className="prefs-title">
          <h3 className="settings-caption">{t('settings.diagnostics')}</h3>
          <button onClick={() => setPreview(diagnosticSnapshot(hosts, version))}>{t('settings.createReport')}</button>
        </div>
        <p>{t('settings.diagnosticsHint')}</p>
        {preview && (
          <>
            <pre className="report-preview" tabIndex={0}>
              {preview}
            </pre>
            <div className="prefs-title">
              <button onClick={() => setPreview('')}>{t('settings.discardReport')}</button>
              <a
                download="pitter-diagnostics.json"
                href={'data:application/json;charset=utf-8,' + encodeURIComponent(preview)}
              >
                {t('settings.downloadReport')}
              </a>
            </div>
          </>
        )}
      </section>
    </>
  )
}
