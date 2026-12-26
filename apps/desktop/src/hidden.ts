/**
 * Whether the app was launched without a window for testing. Such an app skips owner verification (Touch ID),
 * so the installed build accepts it only when launched isolated with its own data folder and keychain name.
 */
export const isHidden = (env: NodeJS.ProcessEnv, packaged: boolean) =>
  env.PITTER_TEST_HIDDEN === '1' && (!packaged || !!env.PITTER_USER_DATA)
