/** 서버와 같은 규칙: 숫자 6~12자리. */
export const PIN = /^\d{6,12}$/

/** PIN 칸. 숫자 자판을 띄우고, 저장된 비밀번호를 채우지 않는다. */
export const pinInput = {
  type: 'password',
  inputMode: 'numeric',
  autoComplete: 'off',
  maxLength: 12,
  style: {
    width: '100%',
    height: 48,
    boxSizing: 'border-box',
    padding: '0 12px',
    borderRadius: 10,
    border: '1px solid var(--line2)',
    background: 'var(--bg)',
    color: 'var(--text)',
    // 16px보다 작으면 iOS가 화면을 확대한다.
    fontSize: 18,
  },
} as const
