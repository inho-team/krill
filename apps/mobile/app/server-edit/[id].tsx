import { useLocalSearchParams } from 'expo-router'
import { serverEditKey } from '../../src/state/device-drafts'
import { folderOf } from '../../src/state/server-files'
import { FileEditor } from '../../src/ui/file-editor'
import { useServerSubtitle } from '../../src/ui/use-connections'
import { useServerText } from '../../src/ui/use-server-files'

/** Edits a text file on a saved server. */
export default function ServerEdit() {
  const { id, path } = useLocalSearchParams<{ id: string; path: string }>()
  const source = useServerText(id)
  const subtitle = useServerSubtitle(id, folderOf(path))
  return (
    <FileEditor
      key={`${id}/${path}`}
      server
      source={source}
      draftKey={serverEditKey(id, path)}
      path={path}
      subtitle={subtitle}
    />
  )
}
