// 쿠키 암호화 시험의 앱 쪽. STEP=write면 저장하고 read면 읽는다. 시험 쿠키만 쓴다.
import { app, session } from 'electron'
app.setName('krill-browser-probe')
app.setPath('userData', process.env.DATA)
app.setActivationPolicy?.('accessory')
// 실제 키체인은 REAL_KEYCHAIN=1일 때만 쓴다(사용자 동의 필요).
if (process.env.REAL_KEYCHAIN !== '1') app.commandLine.appendSwitch('use-mock-keychain')
void app.whenReady().then(async () => {
  const { cookies } = session.fromPartition('persist:probe')
  if (process.env.STEP === 'write') {
    await cookies.set({ url: 'https://probe.test/', name: 'c', value: 'cookie-probe', secure: true, expirationDate: Date.now() / 1000 + 86_400 })
    await cookies.flushStore()
  } else console.log(`READ ${(await cookies.get({ name: 'c' }))[0]?.value === 'cookie-probe'}`)
  app.exit(0)
})
