import { File, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'
import { Vault } from './vault'

const KEY = 'pitter.credentials'
// Readable only while unlocked, and not carried to a new phone by a backup.
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
const mark = new File(Paths.document, 'installed')

export const deviceVault = new Vault(
  {
    get: () => SecureStore.getItemAsync(KEY, options),
    set: (value) => SecureStore.setItemAsync(KEY, value, options),
    remove: () => SecureStore.deleteItemAsync(KEY, options),
  },
  { exists: () => mark.exists, create: () => mark.create() },
)
