const BASE = import.meta.env.VITE_API_URL ?? ''
const TOKEN_KEY = 'desk.token'

export const session = {
  get token() {
    return localStorage.getItem(TOKEN_KEY) ?? ''
  },
  set token(value: string) {
    localStorage.setItem(TOKEN_KEY, value)
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY)
  },
}

export class ApiError extends Error {
  status: number
  errors: Record<string, string[]>
  constructor(status: number, message: string, errors: Record<string, string[]> = {}) {
    super(message)
    this.status = status
    this.errors = errors
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {}
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  if (session.token) headers.authorization = `Bearer ${session.token}`

  let response: Response
  try {
    response = await fetch(BASE + path, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  } catch {
    throw new ApiError(0, 'Cannot reach the API. Is the worker running?')
  }

  if (response.status === 401 && !path.startsWith('/api/auth/')) {
    session.clear()
    window.dispatchEvent(new Event('desk:signed-out'))
  }

  const raw = await response.text()
  let body: unknown = null
  try {
    body = raw ? JSON.parse(raw) : null
  } catch {
    body = raw
  }

  if (!response.ok) {
    const data = (body ?? {}) as { message?: string; errors?: Record<string, string[]> }
    throw new ApiError(response.status, data.message ?? 'Request failed', data.errors ?? {})
  }
  return body as T
}

const asDate = (value?: string | null) => {
  if (!value) return null
  return new Date(value.includes('T') ? value : value.replace(' ', 'T') + 'Z')
}

export const when = (iso?: string | null) => {
  const date = asDate(iso)
  return date ? date.toLocaleString('en-ZA', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'
}

export const day = (iso?: string | null) => {
  const date = asDate(iso)
  return date ? date.toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
}

/** "in 20m", "3h late" — how far a clock is from its due time. */
export const relative = (iso?: string | null) => {
  const date = asDate(iso)
  if (!date) return '—'
  const minutes = Math.round((date.getTime() - Date.now()) / 60000)
  const size = Math.abs(minutes)
  const label = size < 60 ? `${size}m` : size < 1440 ? `${Math.round(size / 60)}h` : `${Math.round(size / 1440)}d`
  return minutes >= 0 ? `in ${label}` : `${label} ago`
}
