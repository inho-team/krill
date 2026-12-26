import { fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_PERSONALITY, type Member, type Team } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { autoWrite } from '../src/team/autowrite.js'
import { MemberDialog } from '../src/team/MemberDialog.js'
import { TeamDialog } from '../src/team/TeamDialog.js'

const team = (id: string, name: string, over: Partial<Team> = {}): Team => ({
  id,
  name,
  color: 'purple',
  owns: '',
  memberIds: [],
  leadId: null,
  defaultSpace: null,
  pickUp: 'label',
  workflow: 'review',
  createdAt: 1,
  ...over,
})
const seoha: Member = {
  id: 'm1',
  name: '서하',
  color: '#D0694A',
  role: 'Release manager',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: 'You are 서하.',
  createdAt: 1,
}

test('autoWrite follows the mockup template and role duty', () => {
  expect(autoWrite({ name: '서하', role: 'Release manager', team: 'Release' })).toBe(
    [
      'You are 서하, the Release manager on Release.',
      '- Write release notes in docs/release and keep tags and changelogs aligned with main.',
      '- When done, write the result and what is left on the ticket.',
    ].join('\n'),
  )
  expect(autoWrite({ name: 'X', role: 'Designer', team: '' })).toContain(
    '- Stay within the ticket scope and record results on the ticket when done.',
  )
})

function member(props: Partial<Parameters<typeof MemberDialog>[0]> = {}) {
  const onSave = vi.fn(async () => undefined)
  const onDelete = vi.fn(async () => undefined)
  const onClose = vi.fn()
  render(
    <I18nProvider lang="en">
      <MemberDialog
        teams={[team('t1', 'Release'), team('t2', 'Docs')]}
        memberTeams={[]}
        onSave={onSave}
        onDelete={onDelete}
        onClose={onClose}
        onConnectEngine={() => undefined}
        {...props}
      />
    </I18nProvider>,
  )
  return { onSave, onDelete, onClose }
}

test('new member: save is disabled until named, then sends all fields', async () => {
  const { onSave } = member()
  expect(screen.getByRole('dialog', { name: 'New bot' })).toBeTruthy()
  const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
  expect(save.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: '하린' } })
  fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'QA' } })
  fireEvent.click(screen.getByRole('button', { name: 'Release' }))
  fireEvent.click(screen.getByRole('button', { name: 'Casual' }))
  fireEvent.click(screen.getByRole('button', { name: 'Small commits' }))
  fireEvent.click(screen.getByRole('button', { name: /Claude Code/ }))
  fireEvent.click(screen.getByRole('option', { name: /Gemini CLI/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Auto-write' }))
  expect((screen.getByLabelText('Instructions') as HTMLTextAreaElement).value).toContain(
    'You are 하린, the QA on Release.',
  )
  expect(screen.getByRole('button', { name: 'Rewrite' })).toBeTruthy()
  fireEvent.click(save)
  await Promise.resolve()
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({
      name: '하린',
      role: 'QA',
      engine: 'gemini',
      teamIds: ['t1'],
      personality: expect.objectContaining({ tone: 'casual', traits: ['Thorough', 'Test first', 'Small commits'] }),
    }),
  )
})

test('existing member: title, delete needs a second click, edit workflow opens it', async () => {
  const onWorkflow = vi.fn()
  const { onDelete, onClose } = member({ member: seoha, memberTeams: ['t1'], onWorkflow })
  expect(screen.getByRole('dialog', { name: '서하 · Bot settings' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Release' }).getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Edit workflow' }))
  expect(onWorkflow).toHaveBeenCalled()
  expect(onClose).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Delete bot' }))
  expect(onDelete).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Delete 서하?' }))
  expect(onDelete).toHaveBeenCalled()
})

test('new team: name, colour, members with a lead, space and workflow', async () => {
  const onSave = vi.fn(async () => undefined)
  const onCreateAndEdit = vi.fn(async () => undefined)
  render(
    <I18nProvider lang="en">
      <TeamDialog
        members={[seoha, { ...seoha, id: 'm2', name: '도윤' }]}
        spaces={[{ hostId: 'h', worktreeId: 'w', label: 'krill · main' }]}
        onSave={onSave}
        onCreateAndEdit={onCreateAndEdit}
        onClose={() => undefined}
      />
    </I18nProvider>,
  )
  fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'QA' } })
  fireEvent.click(screen.getByRole('button', { name: 'Team colour blue' }))
  fireEvent.change(screen.getByLabelText('What the team owns'), { target: { value: 'Hands-on checks' } })
  fireEvent.click(screen.getByRole('button', { name: '서하 - Release manager' }))
  fireEvent.click(screen.getByRole('button', { name: '도윤 - Release manager' }))
  fireEvent.click(screen.getByRole('button', { name: 'Make 도윤 team lead' }))
  fireEvent.click(screen.getByRole('button', { name: 'More settings' }))
  fireEvent.change(screen.getByLabelText('Default space'), { target: { value: 'h\u0000w' } })
  fireEvent.click(screen.getByRole('button', { name: /Release pipeline/ }))
  expect((screen.getByRole('button', { name: 'Create and edit workflow' }) as HTMLButtonElement).disabled).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Create team' }))
  await Promise.resolve()
  expect(onSave).toHaveBeenCalledWith({
    name: 'QA',
    color: 'blue',
    owns: 'Hands-on checks',
    memberIds: ['m1', 'm2'],
    leadId: 'm2',
    defaultSpace: { hostId: 'h', worktreeId: 'w' },
    pickUp: 'label',
    workflow: 'release',
  })
})

test('특성을 쓰다 Esc를 누르면 입력만 취소하고 창은 남는다', () => {
  const { onClose } = member({ member: seoha })
  fireEvent.click(screen.getByRole('button', { name: '+ Add custom' }))
  fireEvent.keyDown(screen.getByRole('textbox', { name: '+ Add custom' }), { key: 'Escape' })
  expect(screen.getByRole('button', { name: '+ Add custom' })).toBeTruthy()
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
})

test('있는 팀의 틀을 바꾸면 워크플로우가 바뀐다고 먼저 알린다', () => {
  render(
    <I18nProvider lang="en">
      <TeamDialog
        team={team('t1', 'Release')}
        members={[]}
        spaces={[]}
        onSave={async () => undefined}
        onClose={() => undefined}
      />
    </I18nProvider>,
  )
  expect(screen.queryByRole('note')).toBeNull()
  const other = team('t1', 'Release').workflow === 'blank' ? /Review loop/ : /Blank workflow/
  fireEvent.click(screen.getByRole('button', { name: other }))
  expect(screen.getByRole('note').textContent).toContain('turns it off')
})

test('새 팀은 이름만 있으면 만든다. 까닭을 이름 칸에서 알리고, Bot이 없으면 만드는 길을 보인다', async () => {
  const onSave = vi.fn(async () => undefined)
  const onNewMember = vi.fn()
  render(
    <I18nProvider lang="en">
      <TeamDialog members={[]} spaces={[]} onSave={onSave} onNewMember={onNewMember} onClose={() => undefined} />
    </I18nProvider>,
  )
  const name = screen.getByLabelText<HTMLInputElement>('Team name')
  expect(document.activeElement).toBe(name)
  const why = document.getElementById(name.getAttribute('aria-describedby')!)!
  expect(why.textContent).toMatch(/A name is all you need/)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Create team' }).disabled).toBe(true)
  // 고르지 않아도 되는 것은 접혀 있다.
  expect(screen.queryByLabelText('Default space')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Create a bot' }))
  expect(onNewMember).toHaveBeenCalled()
  fireEvent.change(name, { target: { value: 'QA' } })
  expect(name.getAttribute('aria-describedby')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Create team' }))
  await Promise.resolve()
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'QA', pickUp: 'label', workflow: 'review' }))
})
