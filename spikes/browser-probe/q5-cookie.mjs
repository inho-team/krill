// App side of the cookie encryption test. Stores with STEP=write and reads with read. Uses only test cookies.
import { app, session } from 'electron'
app.setName('krill-browser-probe')
app.setPath('userData', process.env.DATA)
app.setActivationPolicy?.('accessory')
// The real keychain is used only with REAL_KEYCHAIN=1 (needs the user's consent).
if (process.env.REAL_KEYCHAIN !== '1') app.commandLine.appendSwitch('use-mock-keychain')
void app.whenReady().then(async () => {
  const { cookies } = session.fromPartition('persist:probe')
  if (process.env.STEP === 'write') {
    await cookies.set({ url: 'https://probe.test/', name: 'c', value: 'cookie-probe', secure: true, expirationDate: Date.now() / 1000 + 86_400 })
    await cookies.flushStore()
  } else console.log(`READ ${(await cookies.get({ name: 'c' }))[0]?.value === 'cookie-probe'}`)
  app.exit(0)
})
