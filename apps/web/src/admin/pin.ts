/** Same rule as the server: 6 to 12 digits. */
export const PIN = /^\d{6,12}$/

/** PIN field. Opens the numeric keyboard and does not fill in saved passwords. */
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
    // Below 16px, iOS zooms the page.
    fontSize: 18,
  },
} as const
