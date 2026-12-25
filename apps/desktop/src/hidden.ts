/**
 * 시험용으로 창 없이 띄운 앱인지. 그런 앱은 본인 확인(Touch ID)을 건너뛰므로,
 * 설치본에서는 데이터 폴더와 키체인 이름을 따로 쓰게 격리해 띄운 때만 받는다.
 */
export const isHidden = (env: NodeJS.ProcessEnv, packaged: boolean) =>
  env.PITTER_TEST_HIDDEN === '1' && (!packaged || !!env.PITTER_USER_DATA)
