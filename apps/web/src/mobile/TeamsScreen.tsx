import { memberLabel } from '@pitter/protocol'
import { exceptAssistant, memberStatus, type Member } from '@pitter/protocol'
import { useMemo, useState } from 'react'
import { DefaultBotRow } from '../agent/Assistant.js'
import { EngineMark } from '../agent/EngineMark.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { Avatar, MEMBER_BADGE, memberLine } from '../chrome/AgentsPanel.js'
import { useI18n } from '../i18n/index.js'
import { primaryUsage, clampPercent } from '../settings/appearance.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { barEngines } from '../settings/usage-text.js'
import { GearIcon, PencilIcon, PlugIcon, WorkflowIcon } from '../theme/icons.js'
import { IconButton } from './parts.js'
import { BottomTabs, type MobileTab } from './SpacesScreen.js'
import { MemberSheet, NewTeamSheet } from './TeamSheets.js'
import { WorkflowScreen } from './WorkflowScreen.js'

type Props = {
  store: PitterStore
  /** 팀원 세션을 열었다(세션 화면으로 간다). */
  onOpen(): void
  onSettings(): void
  onTab(tab: MobileTab): void
}

/** 모바일 Bots 탭 화면(시안 5.1절): 사용량 카드 → 기본 Bot → 팀 머리 → 팀원 행 → 새 팀·Bot 추가. */
export function TeamsScreen({ store, onOpen, onSettings, onTab }: Props) {
  const { t } = useI18n()
  const hosts = usePitter(store, (s) => s.hosts)
  const agents = usePitter(store, (s) => s.agents)
  const teams = usePitter(store, (s) => s.teams)
  const members = usePitter(store, (s) => s.members)
  const workflows = usePitter(store, (s) => s.workflows)
  const runs = usePitter(store, (s) => s.runs)
  const editor = usePitter(store, (s) => s.editor)
  const flow = editor ? workflows.find((w) => w.id === editor.workflowId) : undefined
  const settings = usePitterSettings()
  const usage = primaryUsage(hosts, settings.usage)
  const connected = hosts.filter((h) => h.state === 'connected').length
  const [editing, setEditing] = useState<string>()
  const [newTeam, setNewTeam] = useState(false)
  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members])
  // 어느 팀에도 없는 팀원도 보이게 한다.
  const loose = exceptAssistant(members).filter((m) => !teams.some((x) => x.memberIds.includes(m.id)))
  const groups = [
    ...teams.map((x) => ({
      id: x.id,
      name: x.name,
      leadId: x.leadId,
      count: x.memberIds.length,
      list: exceptAssistant(x.memberIds.flatMap((id) => byId.get(id) ?? [])),
    })),
    ...(loose.length > 0 ? [{ id: '', name: t('team.noTeam'), leadId: null, count: loose.length, list: loose }] : []),
  ]
  const open = (m: Member) => {
    if (store.openMember(m.id) === 'no-worktree') return store.notify(new Error(t('menu.noWorktree')))
    onOpen()
  }
  const editMember = editing && editing !== 'new' ? byId.get(editing) : undefined

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '20px 20px 12px' }}>
        <h1 style={{ margin: 0, flex: 1, fontSize: 22, fontWeight: 600 }}>{t('mobile.teams')}</h1>
        <IconButton label={t('mobile.settings')} onClick={onSettings}>
          <GearIcon size={19} />
        </IconButton>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 12px 96px' }}>
        <button
          aria-label={t('mobile.usageCard')}
          onClick={onSettings}
          style={{
            width: 'calc(100% - 16px)',
            margin: '0 8px 4px',
            height: 44,
            padding: '0 14px',
            borderRadius: 12,
            border: '1px solid var(--line)',
            background: 'var(--surface)',
            display: 'flex',
            alignItems: 'center',
            gap: 16,
          }}
        >
          {barEngines(usage?.engines ?? []).map((e) => {
            const w = e.status === 'ok' ? e.windows[0] : undefined
            return (
              <span key={e.engine} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <EngineMark agent={e.engine} size={17} />
                <span style={{ fontSize: 14, fontWeight: 600 }}>{w ? clampPercent(w.usedPercent) : '–'}</span>
                {w && <span style={{ fontSize: 11, fontWeight: 500, marginLeft: -5 }}>%</span>}
              </span>
            )
          })}
          <span
            style={{
              marginLeft: 'auto',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              color: 'var(--muted)',
              fontSize: 12.5,
            }}
          >
            <PlugIcon size={16} />
            {connected}
          </span>
        </button>
        <DefaultBotRow store={store} onOpen={onOpen} large />
        {groups.length === 0 && (
          <p style={{ padding: '14px 8px', fontSize: 13, color: 'var(--muted)' }}>{t('team.empty')}</p>
        )}
        {groups.map((g) => (
          <section key={g.id || 'loose'} role="group" aria-label={g.name}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 8px 6px' }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text3)' }}>{g.name}</span>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{g.count}</span>
              {g.id && (
                <button
                  onClick={() => void store.openWorkflow('team', g.id).catch(() => {})}
                  style={{
                    marginLeft: 'auto',
                    height: 32,
                    padding: '0 10px',
                    borderRadius: 8,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 12,
                    color: 'var(--text3)',
                  }}
                >
                  <WorkflowIcon size={17} />
                  {t('mobile.workflow')}
                </button>
              )}
            </div>
            {g.list.map((m) => {
              const status = memberStatus(m, agents)
              const badge = MEMBER_BADGE[status]
              return (
                <div key={m.id} data-member={m.id} style={{ display: 'flex', alignItems: 'center', borderRadius: 12 }}>
                  <button
                    onClick={() => open(m)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '10px 4px 10px 8px',
                      textAlign: 'left',
                    }}
                  >
                    <Avatar m={m} size={40} font={16} />
                    <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <span style={{ fontSize: 15, fontWeight: 600 }}>{memberLabel(m)}</span>
                        {g.leadId === m.id && (
                          <span title={t('team.lead')} style={{ fontSize: 12, color: 'var(--accent)' }}>
                            ★
                          </span>
                        )}
                        <span
                          style={{
                            marginLeft: 'auto',
                            padding: '1px 7px',
                            borderRadius: 4,
                            fontSize: 11,
                            fontWeight: 600,
                            lineHeight: '16px',
                            background: badge.bg,
                            color: badge.fg,
                          }}
                        >
                          {t(`team.status.${status}`)}
                        </span>
                      </span>
                      <span
                        style={{
                          fontSize: 13,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          color: status === 'need' ? 'var(--redtext)' : 'var(--text4)',
                        }}
                      >
                        {memberLine(m, agents, t('team.notStarted'))}
                      </span>
                    </span>
                  </button>
                  <IconButton label={`${m.name} · ${t('team.memberSettings')}`} onClick={() => setEditing(m.id)}>
                    <PencilIcon size={16} />
                  </IconButton>
                </div>
              )
            })}
          </section>
        ))}
        <div style={{ display: 'flex', gap: 8, margin: '12px 8px 0' }}>
          {[
            { label: t('mobile.newTeam'), onClick: () => setNewTeam(true) },
            { label: t('mobile.addMember'), onClick: () => setEditing('new') },
          ].map((b) => (
            <button
              key={b.label}
              onClick={b.onClick}
              style={{
                flex: 1,
                height: 46,
                borderRadius: 12,
                border: '1px dashed var(--line2)',
                color: 'var(--text4)',
                fontSize: 14,
              }}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
      <BottomTabs active="teams" onTab={onTab} />
      {editing && (
        <MemberSheet
          {...(editMember ? { member: editMember } : {})}
          teamName={teams.find((x) => editMember && x.memberIds.includes(editMember.id))?.name ?? ''}
          onSave={(d) => (editMember ? store.patchMember(editMember.id, d) : store.createMember(d))}
          onConnectEngine={() => {
            setEditing(undefined)
            onSettings()
          }}
          onClose={() => setEditing(undefined)}
        />
      )}
      {flow && (
        <WorkflowScreen
          workflow={flow}
          runs={runs}
          teams={teams}
          members={members}
          onSave={(input) => store.saveWorkflow(flow.id, input)}
          onOn={(on) => store.setWorkflowOn(flow.id, on)}
          onTest={() => store.runWorkflow(flow.id)}
          onDecide={store.decideRun}
          onOwner={(scope, id) => void store.openWorkflow(scope, id).catch(() => {})}
          onClose={store.closeWorkflow}
        />
      )}
      {newTeam && (
        <NewTeamSheet
          members={members}
          onCreate={(input) => store.createTeam(input)}
          onClose={() => setNewTeam(false)}
        />
      )}
    </div>
  )
}
