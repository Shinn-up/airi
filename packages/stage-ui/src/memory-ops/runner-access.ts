let pairing: { origin: string, token: string, controller: AbortController } | undefined

export function pairRunner(base: string, token: string) {
  pairing?.controller.abort()
  pairing = undefined
  if (!token.trim())
    return
  const url = new URL(base)
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || !['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use a loopback origin for the local runner.')
  }
  pairing = { origin: url.origin, token: token.trim(), controller: new AbortController() }
}

export async function runnerFetch(target: string, init?: RequestInit) {
  const url = new URL(target)
  if (!pairing || url.origin !== pairing.origin)
    throw new Error('Pair this local runner first.')
  const headers = new Headers(init?.headers)
  headers.set('Authorization', `Bearer ${pairing.token}`)
  const session = pairing.controller.signal
  const signal = init?.signal ? AbortSignal.any([session, init.signal]) : session
  const response = await fetch(target, { ...init, signal, headers, redirect: 'error', credentials: 'omit', cache: 'no-store' })
  signal.throwIfAborted()
  return response
}
