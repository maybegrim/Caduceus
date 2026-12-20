import { browserBootstrap } from '@/lib/browser-transport'

function normalizeHeaders(headers: HeadersInit | undefined): Record<string, string> {
  if (!headers) {
    return {}
  }

  if (headers instanceof Headers) {
    const out: Record<string, string> = {}
    headers.forEach((value, key) => {
      out[key] = value
    })

    return out
  }

  if (Array.isArray(headers)) {
    const out: Record<string, string> = {}

    for (const [key, value] of headers) {
      out[key] = value
    }

    return out
  }

  return { ...headers }
}

export function caduceusSessionToken(): string {
  if (typeof window !== 'undefined') {
    const injected = (window as unknown as { __HERMESBOT_SESSION_TOKEN__?: string }).__HERMESBOT_SESSION_TOKEN__

    if (typeof injected === 'string' && injected.trim()) {
      return injected.trim()
    }
  }

  return browserBootstrap()?.token?.trim() || ''
}

export function caduceusHostHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = caduceusSessionToken()

  return {
    ...extra,
    ...(token ? { 'X-Hermes-Session-Token': token } : {})
  }
}

export function caduceusHostFetch(input: string, init?: RequestInit): Promise<Response> {
  return fetch(input, {
    cache: 'no-store',
    ...init,
    headers: caduceusHostHeaders(normalizeHeaders(init?.headers))
  })
}
