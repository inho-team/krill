/** frame of a page → main: whether this document is waiting for a passkey. */
export const PASSKEY_PENDING = 'pitter:browser:passkey:pending'
/** main → frame of a page: cancels the pending passkey request. */
export const PASSKEY_CANCEL = 'pitter:browser:passkey:cancel'
