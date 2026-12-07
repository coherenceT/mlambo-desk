/// <reference types="@cloudflare/workers-types" />

export type Env = { DB: D1Database; ASSETS: Fetcher }

export type Role = 'Admin' | 'Agent'
export type Status = 'new' | 'open' | 'pending' | 'resolved' | 'closed'
export type Priority = 'low' | 'normal' | 'high' | 'urgent'
export type Category = 'Bug' | 'Question' | 'Billing' | 'Access' | 'Other'
export type Channel = 'Portal' | 'Email' | 'Phone'

export type User = { id: number; email: string; full_name: string; role: Role }

export const STATUSES: Status[] = ['new', 'open', 'pending', 'resolved', 'closed']
export const PRIORITIES: Priority[] = ['low', 'normal', 'high', 'urgent']
export const CATEGORIES: Category[] = ['Bug', 'Question', 'Billing', 'Access', 'Other']
export const CHANNELS: Channel[] = ['Portal', 'Email', 'Phone']

/**
 * A ticket only moves along the paths support work actually takes: it is
 * acknowledged, parked while the customer answers, then resolved and closed.
 * Reopening a resolved or closed ticket is allowed; skipping straight from new
 * to resolved is not, because that would hide the first response.
 */
const TRANSITIONS: Record<Status, Status[]> = {
  new: ['open', 'closed'],
  open: ['pending', 'resolved', 'closed'],
  pending: ['open', 'resolved', 'closed'],
  resolved: ['open', 'closed'],
  closed: ['open'],
}

export const canMove = (from: Status, to: Status): boolean => from === to || TRANSITIONS[from].includes(to)

/** Used when a database has no policy row for a priority. */
const FALLBACK_SLA: Record<Priority, { first: number; resolution: number }> = {
  urgent: { first: 15, resolution: 120 },
  high: { first: 60, resolution: 480 },
  normal: { first: 240, resolution: 1440 },
  low: { first: 480, resolution: 2880 },
}

export const slaFor = async (db: D1Database, priority: Priority) => {
  const row = await db
    .prepare('SELECT first_response_minutes AS first, resolution_minutes AS resolution FROM sla_policies WHERE priority = ?')
    .bind(priority)
    .first<{ first: number; resolution: number }>()
  return row ?? FALLBACK_SLA[priority]
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: JSON_HEADERS })

export const failure = (message: string, status = 400, errors?: Record<string, string[]>): Response =>
  json({ message, ...(errors ? { errors } : {}) }, status)

export const notFound = (what: string) => failure(`${what} not found`, 404)

export const badRequest = (errors: Record<string, string[]>) =>
  failure('Please check the highlighted fields.', 422, errors)

export const encodeHex = (bytes: Uint8Array): string =>
  [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')

export const decodeHex = (hex: string): Uint8Array =>
  new Uint8Array((hex.match(/.{2}/g) ?? []).map((h) => parseInt(h, 16)))

const ITERATIONS = 100_000

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return `pbkdf2$sha256$${ITERATIONS}$${encodeHex(salt)}$${encodeHex(await derive(password, salt, ITERATIONS))}`
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' },
    key,
    256,
  )
  return new Uint8Array(bits)
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, hash, iterations, salt, expected] = stored.split('$')
  if (scheme !== 'pbkdf2' || hash !== 'sha256' || !salt || !expected) return false
  const actual = encodeHex(await derive(password, decodeHex(salt), Number(iterations) || ITERATIONS))
  if (actual.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < actual.length; i += 1) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i)
  return diff === 0
}

export const bearer = (request: Request): string =>
  (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim()

export async function currentUser(request: Request, env: Env): Promise<User | null> {
  const value = bearer(request)
  if (!value) return null
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.full_name, u.role
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires_at > datetime('now')`,
  )
    .bind(value)
    .first<User>()
  return row ?? null
}

/** Returns the signed-in user, or the Response explaining why the request was refused. */
export async function requireRole(request: Request, env: Env, roles: Role[] = ['Admin', 'Agent']): Promise<User | Response> {
  const user = await currentUser(request, env)
  if (!user) return failure('Sign in to continue.', 401)
  if (!roles.includes(user.role)) return failure('Your role cannot do that.', 403)
  return user
}

export async function audit(
  db: D1Database,
  actor: string,
  action: string,
  entity: string,
  entityId: string | number | null,
  detail: string | null,
): Promise<void> {
  await db
    .prepare('INSERT INTO events (actor, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?)')
    .bind(actor, action, entity, entityId === null ? null : String(entityId), detail)
    .run()
}

/* ------------------------------------------------------------------ time */

const pad = (n: number) => String(n).padStart(2, '0')

/** The 'YYYY-MM-DD HH:MM:SS' form SQLite's datetime() produces, in UTC. */
export const sqlTime = (date: Date): string =>
  `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
  `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`

export const nowSql = (): string => sqlTime(new Date())

export const addMinutes = (from: string, minutes: number): string => {
  const date = new Date(from.replace(' ', 'T') + 'Z')
  date.setUTCMinutes(date.getUTCMinutes() + minutes)
  return sqlTime(date)
}

export const minutesBetween = (from: string, to: string): number =>
  Math.round((new Date(to.replace(' ', 'T') + 'Z').getTime() - new Date(from.replace(' ', 'T') + 'Z').getTime()) / 60000)

/* ------------------------------------------------------------ validation */

export const emailOk = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim())

export const text = (value: unknown, max = 2000): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : ''

export const int = (value: unknown, fallback = 0): number => {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(n) ? n : fallback
}

export const oneOf = <T extends string>(value: unknown, allowed: T[], fallback: T): T =>
  allowed.includes(String(value) as T) ? (String(value) as T) : fallback
