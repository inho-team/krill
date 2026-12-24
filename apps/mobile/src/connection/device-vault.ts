import { File, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'
import { Vault } from './vault'

const KEY = 'pitter.credentials'
// 잠금을 푼 동안에만 읽고, 백업으로 새 폰에 옮기지 않는다.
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
