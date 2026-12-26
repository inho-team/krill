// Limit incoming headers and upload time only. A socket or response timeout would also
// interrupt SSE, long-running operations and upgraded connections. The browser proxy
// has its own streaming policy and does not use these API server options.
export const httpTimeouts = { headersTimeout: 30_000, requestTimeout: 5 * 60_000 }
