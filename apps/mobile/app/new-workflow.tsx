import { newNode } from '@pitter/protocol'
import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { ownerOptions, readOwner } from '../src/state/flow-edit'
import { Field, Picker } from '../src/ui/field'
import { Button, Note, Screen, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { editHref, Problem, useWorkflows } from '../src/ui/workflow'

/** Creates a workflow for a team or Bot and goes straight to editing its steps. */
export default function NewWorkflow() {
  const { lists } = useConnection()
  const { act, busy, problem, off } = useWorkflows()
  const [name, setName] = useState('')
  const [picked, setPicked] = useState('')
  const owners = ownerOptions(lists)
  const owner = readOwner(owners.some((o) => o.id === picked) ? picked : '')
  const create = async () => {
    if (!owner) return
    const before = new Set(lists.workflows?.workflows.map((w) => w.id))
    const after = await act((api) =>
      api.create(owner.scope, owner.ownerId, {
        name: name.trim(),
        nodes: [newNode('trigger.manual', t('flow.kind.trigger.manual'), [])],
        edges: [],
      }),
    )
    const made = after?.workflows.find(
      (w) => !before.has(w.id) && w.ownerId === owner.ownerId && w.name === name.trim(),
    )
    if (made) router.replace(editHref(made.id))
    else if (after) router.back()
  }
  return (
    <Screen back linked title={t('flow.new')}>
      {!lists.teams || !lists.workflows ? (
        <Waiting />
      ) : owners.length === 0 ? (
        <Note>{t('flow.noOwner')}</Note>
      ) : (
        <View style={{ gap: SIZES['space.4'] }}>
          <Field label={t('flow.name')} value={name} maxLength={64} onChangeText={setName} />
          <Picker
            label={t('flow.newOwner')}
            value={owner ? picked : ''}
            options={[{ id: '', label: t('flow.newPick') }, ...owners]}
            onPick={setPicked}
          />
          <Text kind="support" color="muted">
            {t('flow.newHelp')}
          </Text>
          <Problem>{problem}</Problem>
          <Button
            kind="primary"
            label={t('flow.create')}
            busy={busy}
            disabled={off || !owner || !name.trim()}
            onPress={() => void create()}
          />
        </View>
      )}
    </Screen>
  )
}
