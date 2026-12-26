// Entry point. Each process has one keychain name, so opening with the old name's key is left to a second launch of this app.
import { OPEN_OLD } from './old-key.js'

if (process.env[OPEN_OLD]) await (await import('./open-old.js')).openOld(process.env[OPEN_OLD])
else await import('./main.js')
